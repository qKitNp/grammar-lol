// Docs' undocumented annotation opt-in. Always identify this extension itself.
(() => {
  const receive = event => {
    if (typeof event.detail !== "string" || !/^[a-p]{32}$/.test(event.detail)) return;
    window._docs_annotate_canvas_by_ext = event.detail;
    window.removeEventListener("grammarlol-docs-identity", receive);
  };
  window.addEventListener("grammarlol-docs-identity", receive);
  window.dispatchEvent(new Event("grammarlol-docs-ready"));
})();
