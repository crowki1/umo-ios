import Foundation
import UIKit
import WebKit
import Security
import Capacitor

final class UmoShellWebView: WKWebView {
    weak var tabManager: UmoTabManager?

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard let manager = tabManager, manager.shouldPassTouchThrough(point) else {
            return super.point(inside: point, with: event)
        }
        return false
    }
}

final class UmoBridgeViewController: CAPBridgeViewController {
    private var nativeTabs: UmoTabManager?
    private var hidesStatusBar = false

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        return UmoShellWebView(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let shell = webView {
            // The browser chrome is an overlay above the native page WKWebViews.
            // Keep the host surface transparent so the active page remains visible.
            shell.isOpaque = false
            shell.backgroundColor = .clear
            shell.scrollView.isOpaque = false
            shell.scrollView.backgroundColor = .clear
            shell.scrollView.contentInsetAdjustmentBehavior = .never
        }
        let manager = UmoTabManager(shell: webView as? UmoShellWebView)
        nativeTabs = manager
        (webView as? UmoShellWebView)?.tabManager = manager
        bridge?.registerPluginInstance(UmoBrowserPlugin(manager: manager))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        guard let shell = webView, let manager = nativeTabs else { return }
        let root = UIView(frame: view.bounds)
        root.backgroundColor = .black
        root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        shell.removeFromSuperview()
        let tabLayer = UIView(frame: root.bounds)
        tabLayer.backgroundColor = .black
        tabLayer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.addSubview(tabLayer)
        root.addSubview(shell)
        shell.frame = root.bounds
        shell.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view = root
        manager.mount(in: tabLayer)
    }

    override var prefersStatusBarHidden: Bool { hidesStatusBar }

    func setImmersive(_ enabled: Bool) {
        hidesStatusBar = enabled
        setNeedsStatusBarAppearanceUpdate()
    }

    func safeInsets() -> UIEdgeInsets { view.safeAreaInsets }
}

final class UmoTabManager: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private struct PendingLogin {
        let tabID: Int
        let fieldID: Int
        let origin: String
        let kind: String
        let entries: [[String: Any]]
        let created: Date
    }

    final class Tab {
        let id: Int
        let webView: WKWebView
        var address = ""
        var frame = CGRect.zero
        var hidden = true
        var hostRects: [CGRect] = []
        var observations: [NSKeyValueObservation] = []

        init(id: Int, webView: WKWebView) { self.id = id; self.webView = webView }
    }

    weak var shell: UmoShellWebView?
    weak var tabLayer: UIView?
    private var tabs: [Int: Tab] = [:]
    private var activeID: Int?
    private var nextLoginID = 1
    private var pendingLogins: [Int: PendingLogin] = [:]
    var passwordProvider: (() -> [[String: Any]])?

    init(shell: UmoShellWebView?) { self.shell = shell }

    func mount(in layer: UIView) {
        tabLayer = layer
        for tab in tabs.values { mount(tab) }
    }

    func shouldPassTouchThrough(_ point: CGPoint) -> Bool {
        guard let id = activeID, let tab = tabs[id], !tab.hidden, tab.frame.contains(point) else { return false }
        return !tab.hostRects.contains(where: { $0.contains(point) })
    }

    func create(_ id: Int) {
        guard tabs[id] == nil else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let controller = WKUserContentController()
        controller.add(self, name: "umoScroll")
        controller.addUserScript(WKUserScript(source: "(function(){var p=window.scrollY||0;window.addEventListener('scroll',function(){try{var y=window.scrollY||0;window.webkit.messageHandlers.umoScroll.postMessage(y-p);p=y}catch(e){}},{passive:true});})();", injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        controller.add(self, name: "umoNewTab")
        controller.add(self, contentWorld: .defaultClient, name: "umoPassword")
        controller.addUserScript(WKUserScript(source: Self.passwordScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
        config.userContentController = controller
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isHidden = true
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 14.0, *) { web.pageZoom = 1 }
        let tab = Tab(id: id, webView: web)
        tabs[id] = tab
        tab.observations.append(web.observe(\.canGoBack, options: [.initial, .new]) { [weak self] _, _ in self?.sendState(id) })
        tab.observations.append(web.observe(\.canGoForward, options: [.initial, .new]) { [weak self] _, _ in self?.sendState(id) })
        tab.observations.append(web.observe(\.url, options: [.new]) { [weak self] web, _ in
            guard let self, let current = self.tabs[id], let url = web.url, !url.isFileURL else { return }
            let previous = current.address
            current.address = url.absoluteString
            if !web.isLoading && previous != current.address {
                self.event(id, name: "did-navigate-in-page", payload: ["url": current.address, "isMainFrame": true])
            }
            self.sendState(id)
        })
        tab.observations.append(web.observe(\.title, options: [.new]) { [weak self] web, _ in
            guard let self, let title = web.title, !title.isEmpty else { return }
            self.event(id, name: "page-title-updated", payload: ["title": title])
        })
        mount(tab)
    }

    private func mount(_ tab: Tab) {
        guard let layer = tabLayer, tab.webView.superview !== layer else { return }
        tab.webView.removeFromSuperview()
        layer.addSubview(tab.webView)
        tab.webView.frame = tab.frame
        tab.webView.isHidden = tab.hidden
    }

    func destroy(_ id: Int) {
        guard let tab = tabs.removeValue(forKey: id) else { return }
        if activeID == id { activeID = nil }
        tab.observations.removeAll()
        tab.webView.configuration.userContentController.removeScriptMessageHandler(forName: "umoScroll")
        tab.webView.configuration.userContentController.removeScriptMessageHandler(forName: "umoNewTab")
        if #available(iOS 14.0, *) { tab.webView.configuration.userContentController.removeScriptMessageHandler(forName: "umoPassword", contentWorld: .defaultClient) }
        pendingLogins = pendingLogins.filter { $0.value.tabID != id }
        tab.webView.stopLoading()
        tab.webView.navigationDelegate = nil
        tab.webView.uiDelegate = nil
        tab.webView.removeFromSuperview()
    }

    func activate(_ id: Int) {
        guard tabs[id] != nil else { return }
        activeID = id
        for tab in tabs.values { tab.webView.isHidden = tab.id != id || tab.hidden }
        sendState(id)
    }

    func setBounds(id: Int, x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat, hidden: Bool, hostRects: [[String: Any]]) {
        guard let tab = tabs[id] else { return }
        tab.frame = CGRect(x: x, y: y, width: max(0, width), height: max(0, height))
        tab.hidden = hidden || width < 1 || height < 1
        tab.hostRects = hostRects.compactMap { item in
            guard let x = item["x"] as? CGFloat, let y = item["y"] as? CGFloat,
                  let w = item["w"] as? CGFloat, let h = item["h"] as? CGFloat else { return nil }
            return CGRect(x: x, y: y, width: w, height: h)
        }
        tab.webView.frame = tab.frame
        tab.webView.isHidden = tab.hidden || activeID != id
    }

    func navigate(_ id: Int, to raw: String) {
        guard let tab = tabs[id], let url = URL(string: raw),
              ["http", "https", "about"].contains(url.scheme?.lowercased() ?? "") else { return }
        tab.address = raw
        if url.host?.lowercased() == "umo.local" {
            let file = (url.path as NSString).lastPathComponent
            let name = file.isEmpty ? "newtab" : (file as NSString).deletingPathExtension
            let ext = (file as NSString).pathExtension.isEmpty ? "html" : (file as NSString).pathExtension
            if let local = Bundle.main.url(forResource: name, withExtension: ext, subdirectory: "public") {
                tab.webView.loadFileURL(local, allowingReadAccessTo: local.deletingLastPathComponent())
            } else {
                tab.webView.loadHTMLString(Self.newTabHTML, baseURL: nil)
            }
            sendState(id)
            return
        }
        if url.scheme == "about" { tab.webView.loadHTMLString("<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><body style='background:#101014;color:#ddd;font:16px -apple-system;padding:24px'>Пустая вкладка</body>", baseURL: nil); return }
        tab.webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 45))
    }

    func back(_ id: Int) { if let w = tabs[id]?.webView, w.canGoBack { w.goBack() } }
    func forward(_ id: Int) { if let w = tabs[id]?.webView, w.canGoForward { w.goForward() } }
    func reload(_ id: Int) { tabs[id]?.webView.reload() }
    func stop(_ id: Int) { tabs[id]?.webView.stopLoading() }
    func clearHistory(_ id: Int) { tabs[id]?.webView.loadHTMLString("<html><body></body></html>", baseURL: nil); tabs[id]?.address = "" }

    func executeJS(_ id: Int, source: String, completion: @escaping (Any?) -> Void) {
        guard let web = tabs[id]?.webView else { completion(nil); return }
        web.evaluateJavaScript(source) { value, _ in completion(value) }
    }

    func find(_ id: Int, query: String, forward: Bool) {
        guard let json = Self.json(query) else { return }
        tabs[id]?.webView.evaluateJavaScript("window.find(\(json),false,\(!forward),true,false,true,false)")
    }

    func textZoom(_ id: Int, factor: CGFloat) {
        guard let web = tabs[id]?.webView else { return }
        if #available(iOS 14.0, *) { web.pageZoom = min(3, max(0.5, factor)) }
    }

    func mute(_ id: Int, muted: Bool) {
        tabs[id]?.webView.evaluateJavaScript("document.querySelectorAll('audio,video').forEach(e=>e.muted=\(muted ? "true" : "false"))")
    }

    func capture(_ id: Int, completion: @escaping (String?) -> Void) {
        guard let web = tabs[id]?.webView else { completion(nil); return }
        web.takeSnapshot(with: nil) { image, _ in
            guard let data = image?.pngData() else { completion(nil); return }
            completion("data:image/png;base64," + data.base64EncodedString())
        }
    }

    func state(_ id: Int) -> [String: Any] {
        guard let tab = tabs[id] else { return ["canGoBack": false, "canGoForward": false, "url": ""] }
        return ["canGoBack": tab.webView.canGoBack, "canGoForward": tab.webView.canGoForward, "url": tab.address]
    }

    func userAgent(_ id: Int, value: String) { if !value.isEmpty { tabs[id]?.webView.customUserAgent = value } }

    private func sendState(_ id: Int) {
        let state = state(id)
        guard let payload = Self.json(state) else { return }
        sendToShell("window.__umoTabState&&window.__umoTabState(\(id),\(payload))")
    }

    private func event(_ id: Int, name: String, payload: [String: Any] = [:]) {
        guard let json = Self.json(payload) else { return }
        sendToShell("window.__umoTabEvent&&window.__umoTabEvent(\(id),\(Self.json(name) ?? "''"),\(json))")
    }

    private func sendToShell(_ js: String) { DispatchQueue.main.async { [weak self] in self?.shell?.evaluateJavaScript(js) } }
    func passwordsChanged() { sendToShell("window.__umoPasswordVaultChanged&&window.__umoPasswordVaultChanged()") }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let tab = tabs.first(where: { $0.value.webView.configuration.userContentController === userContentController })?.value else { return }
        if message.name == "umoScroll" {
            let y = (message.body as? NSNumber)?.doubleValue ?? (message.body as? Double) ?? 0
            event(tab.id, name: "umo-scroll", payload: ["dy": y])
        } else if message.name == "umoNewTab" {
            guard tab.address.lowercased().hasPrefix("https://umo.local/") || tab.address.lowercased() == "https://umo.local" else { return }
            if let data = Self.json(message.body) {
                event(tab.id, name: "console-message", payload: ["message": "__UMO_MSG__" + data])
            }
        } else if message.name == "umoPassword" {
            handlePasswordMessage(message.body, tab: tab)
        }
    }

    private func handlePasswordMessage(_ body: Any, tab: Tab) {
        guard let data = body as? [String: Any], let kind = data["kind"] as? String,
              let webURL = tab.webView.url, let actualOrigin = Self.origin(webURL.absoluteString),
              let reportedOrigin = data["origin"] as? String, Self.origin(reportedOrigin) == actualOrigin else { return }
        if kind == "suggest" {
            guard let fieldID = (data["fieldId"] as? NSNumber)?.intValue,
                  let fieldKind = data["fieldKind"] as? String, let rect = data["rect"] as? [NSNumber], rect.count == 4 else { return }
            let matches = (passwordProvider?() ?? []).filter { entry in
                guard let site = entry["site"] as? String, Self.origin(site) == actualOrigin else { return false }
                return entry["username"] is String
            }.sorted { ($0["username"] as? String ?? "").localizedCaseInsensitiveCompare($1["username"] as? String ?? "") == .orderedAscending }
            let pickerID = nextLoginID
            nextLoginID += 1
            pendingLogins[pickerID] = PendingLogin(tabID: tab.id, fieldID: fieldID, origin: actualOrigin, kind: fieldKind, entries: matches, created: Date())
            let payload: [String: Any] = ["id": pickerID, "action": "show", "guestId": tab.id, "origin": actualOrigin,
                                          "rect": rect.map { $0.doubleValue }, "locked": false,
                                          "names": matches.map { $0["username"] as? String ?? "" }]
            if let json = Self.json(payload) { sendToShell("window.__umoLoginPicker&&window.__umoLoginPicker(\(json))") }
        } else if kind == "save" {
            guard let username = data["username"] as? String, username.count <= 1024,
                  let password = data["password"] as? String, !password.isEmpty, password.count <= 4096 else { return }
            let candidate: [String: Any] = ["site": actualOrigin, "url": webURL.absoluteString, "username": username, "password": password]
            if let json = Self.json(candidate) { sendToShell("window.__umoPasswordSaveCandidate&&window.__umoPasswordSaveCandidate(\(json))") }
        }
    }

    func selectLogin(id: Int, index: Int, completion: @escaping (Bool) -> Void) {
        guard let pending = pendingLogins.removeValue(forKey: id),
              Date().timeIntervalSince(pending.created) < 60,
              activeID == pending.tabID, let tab = tabs[pending.tabID],
              Self.origin(tab.webView.url?.absoluteString ?? "") == pending.origin,
              pending.entries.indices.contains(index),
              let username = pending.entries[index]["username"] as? String,
              let password = pending.entries[index]["password"] as? String else { completion(false); return }
        let userJSON = Self.json(username) ?? "\"\""
        let passwordJSON = Self.json(password) ?? "\"\""
        let source = "(function(){var target=document.querySelector('[data-umo-login-target=\"\(pending.fieldID)\"]');if(!target)return false;var form=target.form||target.closest('form')||document;var user=form.querySelector('input[type=email],input[autocomplete=username],input[name*=user i],input[id*=user i],input[name*=login i],input[id*=login i]');function set(el,v){if(!el)return;var p=Object.getPrototypeOf(el),d=Object.getOwnPropertyDescriptor(p,'value');if(d&&d.set)d.set.call(el,v);else el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}if(user&&user!==target)set(user,\(userJSON));set(target,\(passwordJSON));target.focus();return true;})()"
        tab.webView.evaluateJavaScript(source) { value, _ in completion((value as? Bool) == true) }
    }

    func fillSavedPassword(tabID: Int, site: String, username: String, password: String, completion: @escaping (Bool, String) -> Void) {
        guard activeID == tabID, let tab = tabs[tabID], let actualOrigin = Self.origin(tab.webView.url?.absoluteString ?? ""),
              actualOrigin == Self.origin(site) else { completion(false, "site"); return }
        guard let passwordJSON = Self.json(password), let userJSON = Self.json(username) else { completion(false, "form"); return }
        let source = "(function(){var form=document.querySelector('form')||document;var p=form.querySelector('input[type=password]');if(!p)return false;var u=form.querySelector('input[type=email],input[autocomplete=username],input[name*=user i],input[id*=user i],input[name*=login i],input[id*=login i]');function set(el,v){if(!el)return;var d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value');if(d&&d.set)d.set.call(el,v);else el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}if(u)set(u,\(userJSON));set(p,\(passwordJSON));p.focus();return true;})()"
        tab.webView.evaluateJavaScript(source) { value, _ in completion((value as? Bool) == true, (value as? Bool) == true ? "" : "form") }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let tab = tab(for: webView) else { return }
        event(tab.id, name: "did-start-loading")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let tab = tab(for: webView) else { return }
        if let url = webView.url, !url.isFileURL { tab.address = url.absoluteString }
        event(tab.id, name: "did-finish-load")
        event(tab.id, name: "dom-ready")
        if let title = webView.title, !title.isEmpty { event(tab.id, name: "page-title-updated", payload: ["title": title]) }
        webView.evaluateJavaScript("Array.from(document.querySelectorAll('link[rel~=icon]')).map(x=>x.href).slice(0,4)") { [weak self] value, _ in
            guard let self, let favicons = value as? [String], !favicons.isEmpty else { return }
            self.event(tab.id, name: "page-favicon-updated", payload: ["favicons": favicons])
        }
        event(tab.id, name: "did-stop-loading")
        sendState(tab.id)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard let tab = tab(for: webView) else { return }
        if let url = webView.url, !url.isFileURL { tab.address = url.absoluteString }
        event(tab.id, name: "did-navigate", payload: ["url": tab.address])
        sendState(tab.id)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if let tab = tab(for: webView) { event(tab.id, name: "did-stop-loading"); sendState(tab.id) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if let tab = tab(for: webView) { event(tab.id, name: "did-stop-loading"); sendState(tab.id) }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard navigationAction.targetFrame == nil, let url = navigationAction.request.url else { return nil }
        let payload = Self.json(["url": url.absoluteString, "background": false]) ?? "{}"
        sendToShell("window.__umoOnOpenInNewTab&&window.__umoOnOpenInNewTab(\(payload))")
        return nil
    }

    private func tab(for web: WKWebView) -> Tab? { tabs.values.first(where: { $0.webView === web }) }

    func userAgentHeader() -> String { "" }
    func safeInsets() -> UIEdgeInsets { shell?.window?.safeAreaInsets ?? .zero }

    private static let newTabHTML = "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><title>Новая вкладка</title><body style='margin:0;background:#101014;color:#fff;font:17px -apple-system;display:grid;place-items:center;height:100vh'><div>Новая вкладка<br><small style='color:#888'>Введите адрес в строке браузера</small></div></body>"
    private static let passwordScript = """
    (function(){
      var seq=0, fields=new WeakMap();
      function token(el){var n=fields.get(el);if(!n){n=++seq;fields.set(el,n);el.setAttribute('data-umo-login-target',String(n));}return n;}
      function formFor(el){return el.form||el.closest('form')||document;}
      function passwordFor(el){return el.type==='password'?el:formFor(el).querySelector('input[type=password]');}
      function rect(el){var r=el.getBoundingClientRect(),w=Math.max(1,innerWidth),h=Math.max(1,innerHeight);return [Math.max(0,Math.min(1,r.left/w)),Math.max(0,Math.min(1,r.top/h)),Math.max(0,Math.min(1,r.right/w)),Math.max(0,Math.min(1,r.bottom/h))];}
      function suggest(el){var p=passwordFor(el);if(!p)return;try{window.webkit.messageHandlers.umoPassword.postMessage({kind:'suggest',fieldId:token(p),fieldKind:el.type==='password'?'password':'username',origin:location.origin,rect:rect(el)});}catch(e){}}
      function candidate(form){var p=form.querySelector('input[type=password]');if(!p||!p.value)return;var u=form.querySelector('input[type=email],input[autocomplete=username],input[name*=user i],input[id*=user i],input[name*=login i],input[id*=login i]');try{window.webkit.messageHandlers.umoPassword.postMessage({kind:'save',origin:location.origin,username:u?u.value:'',password:p.value});}catch(e){}}
      document.addEventListener('focusin',function(e){var el=e.target;if(!(el instanceof HTMLInputElement))return;if(el.type==='password'||(passwordFor(el)&&(el.type==='email'||el.type==='text')))suggest(el);},true);
      document.addEventListener('submit',function(e){candidate(e.target);},true);
      document.addEventListener('click',function(e){var b=e.target.closest('button,input[type=submit]');if(!b)return;var f=b.form||b.closest('form');if(f&&f.querySelector('input[type=password]'))candidate(f);},true);
    })();
    """
    static func json(_ value: Any) -> String? {
        guard JSONSerialization.isValidJSONObject(value) || value is String || value is NSNumber else { return nil }
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
              let text = String(data: data, encoding: .utf8) else { return nil }
        return text
    }
    static func origin(_ raw: String) -> String? {
        guard let url = URL(string: raw), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = url.host?.lowercased() else { return nil }
        let port = url.port.map { ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(port)"
    }
}

@objc(UmoBrowserPlugin)
public final class UmoBrowserPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UmoBrowserPlugin"
    public let jsName = "UmoBrowserPlugin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "tabCreate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabDestroy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabActivate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabBounds", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabNavigate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabGoBack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabGoForward", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabReload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabClearHistory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabExecuteJS", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabTextZoom", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabMute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabFind", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabStopFind", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tabSetUA", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getInsets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "securePasswordsGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "securePasswordsSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "passwordSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "changePassword", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removePasswordSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fillSavedPassword", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "passwordPickerSelect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "passwordsSaveCandidate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openExternal", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "toggleImmersive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCacheCookies", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "suggest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "minimizeApp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeApp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printTab", returnType: CAPPluginReturnPromise)
    ]

    private let manager: UmoTabManager
    private let keychainService = "com.umo.browser.passwords"
    private let keychainAccount = "passwords-v1"

    init(manager: UmoTabManager) {
        self.manager = manager
        super.init()
        manager.passwordProvider = { [weak self] in self?.readAllPasswords() ?? [] }
    }

    private func id(_ call: CAPPluginCall) -> Int { Int(call.getInt("id") ?? 0) }
    @objc func tabCreate(_ call: CAPPluginCall) { manager.create(id(call)); call.resolve() }
    @objc func tabDestroy(_ call: CAPPluginCall) { manager.destroy(id(call)); call.resolve() }
    @objc func tabActivate(_ call: CAPPluginCall) { manager.activate(id(call)); call.resolve() }
    @objc func tabBounds(_ call: CAPPluginCall) {
        let r = call.options["hostRects"] as? [[String: Any]] ?? []
        manager.setBounds(id: id(call), x: CGFloat(call.getDouble("x") ?? 0), y: CGFloat(call.getDouble("y") ?? 0), width: CGFloat(call.getDouble("w") ?? 0), height: CGFloat(call.getDouble("h") ?? 0), hidden: call.getBool("hidden") ?? false, hostRects: r)
        call.resolve()
    }
    @objc func tabNavigate(_ call: CAPPluginCall) { manager.navigate(id(call), to: call.getString("url") ?? ""); call.resolve() }
    @objc func tabGoBack(_ call: CAPPluginCall) { manager.back(id(call)); call.resolve() }
    @objc func tabGoForward(_ call: CAPPluginCall) { manager.forward(id(call)); call.resolve() }
    @objc func tabReload(_ call: CAPPluginCall) { manager.reload(id(call)); call.resolve() }
    @objc func tabStop(_ call: CAPPluginCall) { manager.stop(id(call)); call.resolve() }
    @objc func tabClearHistory(_ call: CAPPluginCall) { manager.clearHistory(id(call)); call.resolve() }
    @objc func tabTextZoom(_ call: CAPPluginCall) { manager.textZoom(id(call), factor: CGFloat(call.getDouble("factor") ?? 1)); call.resolve() }
    @objc func tabMute(_ call: CAPPluginCall) { manager.mute(id(call), muted: call.getBool("muted") ?? false); call.resolve() }
    @objc func tabSetUA(_ call: CAPPluginCall) { manager.userAgent(id(call), value: call.getString("ua") ?? ""); call.resolve() }
    @objc func tabFind(_ call: CAPPluginCall) { manager.find(id(call), query: call.getString("q") ?? "", forward: call.getBool("forward") ?? true); call.resolve() }
    @objc func tabStopFind(_ call: CAPPluginCall) { manager.find(id(call), query: "", forward: true); call.resolve() }
    @objc func tabExecuteJS(_ call: CAPPluginCall) {
        manager.executeJS(id(call), source: call.getString("js") ?? "") { result in
            call.resolve(["result": UmoTabManager.json(result ?? NSNull()) ?? "null"])
        }
    }
    @objc func tabCapture(_ call: CAPPluginCall) {
        manager.capture(id(call)) { data in call.resolve(["dataUrl": data ?? ""]) }
    }
    @objc func getInsets(_ call: CAPPluginCall) {
        let i = manager.safeInsets()
        call.resolve(["topCss": i.top, "bottomCss": i.bottom, "leftCss": i.left, "rightCss": i.right])
    }
    @objc func openExternal(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { call.resolve(["ok": false]); return }
        UIApplication.shared.open(url) { call.resolve(["ok": $0]) }
    }
    @objc func toggleImmersive(_ call: CAPPluginCall) {
        guard let vc = bridge?.viewController as? UmoBridgeViewController else { call.resolve(["ok": false]); return }
        let enabled = !(vc.prefersStatusBarHidden)
        vc.setImmersive(enabled)
        call.resolve(["ok": true, "enabled": enabled])
    }
    @objc func clearCacheCookies(_ call: CAPPluginCall) {
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast) { call.resolve(["ok": true]) }
    }
    @objc func suggest(_ call: CAPPluginCall) {
        guard let query = call.getString("query"), !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              var parts = URLComponents(string: "https://suggestqueries.google.com/complete/search") else { call.resolve(["list": []]); return }
        parts.queryItems = [URLQueryItem(name: "client", value: "firefox"), URLQueryItem(name: "q", value: query)]
        guard let url = parts.url else { call.resolve(["list": []]); return }
        URLSession.shared.dataTask(with: url) { data, _, _ in
            var list: [String] = []
            if let data, let decoded = try? JSONSerialization.jsonObject(with: data) as? [Any],
               decoded.count > 1, let values = decoded[1] as? [String] { list = values }
            DispatchQueue.main.async { call.resolve(["list": list]) }
        }.resume()
    }
    @objc func securePasswordsGet(_ call: CAPPluginCall) {
        call.resolve(["passwords": readAllPasswords().map { entry in var safe = entry; safe.removeValue(forKey: "password"); return safe }])
    }
    @objc func securePasswordsSet(_ call: CAPPluginCall) {
        guard let passwords = call.options["passwords"] as? [[String: Any]],
              let data = try? JSONSerialization.data(withJSONObject: passwords, options: [.fragmentsAllowed]) else { call.resolve(["ok": false]); return }
        let ok = keychainWrite(data)
        if ok { manager.passwordsChanged() }
        call.resolve(["ok": ok])
    }
    @objc func passwordSecret(_ call: CAPPluginCall) {
        let site = call.getString("site") ?? "", username = call.getString("username") ?? ""
        guard let entry = readAllPasswords().first(where: { UmoTabManager.origin($0["site"] as? String ?? "") == UmoTabManager.origin(site) && ($0["username"] as? String ?? "") == username }),
              let password = entry["password"] as? String else { call.resolve(["ok": false]); return }
        if call.getBool("copy") == true { UIPasteboard.general.string = password }
        call.resolve(["ok": true, "password": password])
    }
    @objc func changePassword(_ call: CAPPluginCall) {
        let action = call.getString("action") ?? "", site = call.getString("site") ?? "", username = call.getString("username") ?? ""
        var entries = readAllPasswords()
        let index = entries.firstIndex { ($0["site"] as? String) == site && ($0["username"] as? String) == username }
        if action == "delete" {
            guard let index else { call.resolve(["ok": false]); return }
            entries.remove(at: index)
        } else if action == "add" || action == "edit" {
            let targetSite = call.getString("url") ?? site
            guard UmoTabManager.origin(targetSite) == UmoTabManager.origin(site) else { call.resolve(["ok": false]); return }
            let previous = index.map { entries[$0] } ?? [:]
            guard let password = call.getString("password") ?? (previous["password"] as? String), !password.isEmpty else { call.resolve(["ok": false]); return }
            var entry: [String: Any] = previous
            entry["site"] = UmoTabManager.origin(targetSite) ?? targetSite
            entry["username"] = call.getString("newUsername") ?? username
            entry["password"] = password
            for key in ["note", "tags", "url"] { if let value = call.options[key] { entry[key] = value } }
            if action == "edit" { guard let index else { call.resolve(["ok": false]); return }; entries[index] = entry }
            else { entries.append(entry) }
        } else { call.resolve(["ok": false]); return }
        guard let data = try? JSONSerialization.data(withJSONObject: entries, options: [.fragmentsAllowed]) else { call.resolve(["ok": false]); return }
        let ok = keychainWrite(data)
        if ok { manager.passwordsChanged() }
        call.resolve(["ok": ok])
    }
    @objc func removePasswordSelection(_ call: CAPPluginCall) {
        let selected = call.options["items"] as? [[String: Any]] ?? []
        var entries = readAllPasswords()
        let keys = Set(selected.map { "\($0["site"] as? String ?? "")|\($0["username"] as? String ?? "")" })
        entries.removeAll { keys.contains("\($0["site"] as? String ?? "")|\($0["username"] as? String ?? "")") }
        guard let data = try? JSONSerialization.data(withJSONObject: entries, options: [.fragmentsAllowed]) else { call.resolve(["ok": false]); return }
        let ok = keychainWrite(data)
        if ok { manager.passwordsChanged() }
        call.resolve(["ok": ok])
    }
    @objc func passwordsSaveCandidate(_ call: CAPPluginCall) {
        let site = call.getString("site") ?? "", url = call.getString("url") ?? site
        let username = call.getString("username") ?? "", password = call.getString("password") ?? ""
        guard let origin = UmoTabManager.origin(site), UmoTabManager.origin(url) == origin, !password.isEmpty, password.count <= 4096 else { call.resolve(["ok": false]); return }
        var entries = readAllPasswords()
        if let index = entries.firstIndex(where: { UmoTabManager.origin($0["site"] as? String ?? "") == origin && ($0["username"] as? String ?? "") == username }) {
            entries[index]["password"] = password; entries[index]["url"] = url
        } else { entries.append(["site": origin, "url": url, "username": username, "password": password]) }
        guard let data = try? JSONSerialization.data(withJSONObject: entries, options: [.fragmentsAllowed]) else { call.resolve(["ok": false]); return }
        let ok = keychainWrite(data)
        if ok { manager.passwordsChanged() }
        call.resolve(["ok": ok])
    }
    @objc func passwordPickerSelect(_ call: CAPPluginCall) {
        let pickerID = Int(call.getInt("id") ?? -1), index = Int(call.getInt("index") ?? -1)
        manager.selectLogin(id: pickerID, index: index) { call.resolve(["ok": $0]) }
    }
    @objc func fillSavedPassword(_ call: CAPPluginCall) {
        let site = call.getString("site") ?? "", username = call.getString("username") ?? "", tabID = Int(call.getInt("guestId") ?? -1)
        guard let entry = readAllPasswords().first(where: { UmoTabManager.origin($0["site"] as? String ?? "") == UmoTabManager.origin(site) && ($0["username"] as? String ?? "") == username }), let password = entry["password"] as? String else { call.resolve(["ok": false, "reason": "site"]); return }
        manager.fillSavedPassword(tabID: tabID, site: site, username: username, password: password) { ok, reason in call.resolve(["ok": ok, "reason": reason]) }
    }
    @objc func minimizeApp(_ call: CAPPluginCall) { call.resolve(["ok": true]) }
    @objc func closeApp(_ call: CAPPluginCall) { call.resolve(["ok": true]) }
    @objc func printTab(_ call: CAPPluginCall) { call.resolve(["ok": false]) }

    private func keychainRead() -> Data? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService, kSecAttrAccount as String: keychainAccount, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    private func readAllPasswords() -> [[String: Any]] {
        guard let data = keychainRead(), let value = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return value
    }

    private func keychainWrite(_ data: Data) -> Bool {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService, kSecAttrAccount as String: keychainAccount]
        let update: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return true }
        var add = query
        update.forEach { add[$0.key] = $0.value }
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}
