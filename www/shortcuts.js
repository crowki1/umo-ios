'use strict';

// Electron's before-input-event and DOM KeyboardEvent use different modifier names.
function resolveAppCombo(input) {
  if (input.isComposing || input.key === 'Process') return null;
  const ctrl = input.control ?? input.ctrlKey;
  const alt = input.alt ?? input.altKey;
  const shift = input.shift ?? input.shiftKey;
  const meta = input.meta ?? input.metaKey;
  if (meta || (ctrl && alt)) return null;
  const code = input.code || '';
  const key = (/^Key[A-Z]$/.test(code) ? code.slice(3) :
    /^Digit\d$/.test(code) ? code.slice(5) : input.key || code).toLowerCase();
  if (alt) {
    if (shift) return null;
    return ({ arrowleft: 'alt_left', arrowright: 'alt_right', home: 'alt_home', d: 'ctrl_l' })[key] || null;
  }
  if (key === 'f5') return ctrl || shift ? 'ctrl_shift_r' : 'ctrl_r';
  if (!ctrl) {
    if (shift) return key === 'escape' ? 'task_manager' : null;
    return ({ f6: 'ctrl_l', f11: 'f11', f12: 'f12' })[key] || null;
  }
  if (key === 'tab') return shift ? 'ctrl_shift_tab' : 'ctrl_tab';
  if (['=', '+'].includes(key) || ['Equal', 'NumpadAdd'].includes(code)) return 'ctrl_zoom_in';
  if (['-', '_'].includes(key) || ['Minus', 'NumpadSubtract'].includes(code)) return 'ctrl_zoom_out';
  if (shift) {
    if (key === 'delete') return 'clear_data';
    return /^[abefilnoprstw]$/.test(key) ? 'ctrl_shift_' + key : null;
  }
  if (/^[1-9]$/.test(key)) return 'ctrl_num_' + key;
  if (key === '0') return 'ctrl_zoom_reset';
  if (key === 'pageup') return 'ctrl_shift_tab';
  if (key === 'pagedown') return 'ctrl_tab';
  if (key === 'f4') return 'ctrl_w';
  if (key === 'e' || key === 'k') return 'ctrl_l';
  return /^[dfhjlnprtuw]$/.test(key) ? 'ctrl_' + key : null;
}

if (typeof module !== 'undefined') module.exports = resolveAppCombo;
