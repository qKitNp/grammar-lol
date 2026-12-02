// Public extension identity only; no tokens or extension APIs cross this bridge.
(() => {
  const announce = () => window.dispatchEvent(new CustomEvent("grammarlol-docs-identity", { detail: chrome.runtime.id }));
  window.addEventListener("grammarlol-docs-ready", announce);
  announce();
})();
