// Shown once, after installing. The browser only opens a side panel from a click.
self.SidecarI18n.ready.then(() => self.SidecarI18n.applyDom());
let here = null;
if (chrome.windows) chrome.windows.getCurrent().then((w) => { here = w.id; });
document.getElementById('open').addEventListener('click', () => {
  // Called straight from the click: after an await the browser no longer allows it.
  if (chrome.sidePanel) chrome.sidePanel.open({ windowId: here }).catch(() => {});
  else if (typeof browser !== 'undefined' && browser.sidebarAction) browser.sidebarAction.open();
});
