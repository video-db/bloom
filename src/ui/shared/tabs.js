// Tabs (role="tab" in a role="tablist") are one Tab stop: only the chosen one is in the Tab
// order. The arrow keys, Home and End move to another tab and choose it, as a click does.
export function tabKey(event) {
  const tab = event.target?.closest?.('[role="tab"]');
  const list = tab?.closest('[role="tablist"]');
  if (!list || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const at = tabs.indexOf(tab);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (to === undefined) return false;
  event.preventDefault();
  const next = tabs[(to + tabs.length) % tabs.length];
  next.focus();
  next.click();
  return true;
}
