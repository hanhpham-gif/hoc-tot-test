// Navigation hooks avoid circular imports between independent feature modules.
let handlers = {};
export function configureRuntime(value) {
  handlers = value;
}
function invoke(name, args) {
  if (!handlers[name]) throw new Error('Chưa khởi tạo điều hướng: ' + name);
  return handlers[name](...args);
}
export function renderShell(...args) {
  return invoke('renderShell', args);
}
export function navigate(...args) {
  return invoke('navigate', args);
}
export function renderView(...args) {
  return invoke('renderView', args);
}
export function renderLogin(...args) {
  return invoke('renderLogin', args);
}
