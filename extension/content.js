(() => {
  if (globalThis.__grammarLolStop) globalThis.__grammarLolStop();
  let stopped = false, composing = false, timer, revision = 0, busy = false;
  let current = null, checked = "", suggestions = [], dismissed = new Set();
  const isDocs = location.hostname === "docs.google.com" && location.pathname.startsWith("/document/");
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    *{box-sizing:border-box}.mark{position:fixed;border:0;border-bottom:2px solid #db3346;background:transparent;padding:0;pointer-events:auto;cursor:pointer;min-width:4px}
    .card{position:fixed;pointer-events:auto;width:280px;max-height:260px;overflow:auto;background:white;color:#182128;border:1px solid #d9dee3;border-radius:10px;padding:14px;box-shadow:0 8px 30px #0003;font:14px system-ui}
    button{font:inherit}.accept{display:block;width:100%;padding:9px;margin:10px 0;background:#edf8f0;border:1px solid #92c6a1;border-radius:6px;text-align:left;cursor:pointer}
    .dismiss{border:0;background:none;color:#55616d;cursor:pointer}.badge{position:fixed;bottom:14px;right:14px;max-width:320px;padding:8px 12px;border:1px solid #d9dee3;background:white;color:#34424e;border-radius:8px;font:12px system-ui;pointer-events:auto}
  `;
  const marks = document.createElement("div"), card = document.createElement("div"), badge = document.createElement("div");
  card.className = "card"; card.hidden = true; badge.className = "badge"; badge.textContent = "Grammar.lol · ready";
  root.append(style, marks, card, badge); document.documentElement.append(host);
  const setStatus = text => { badge.textContent = "Grammar.lol · " + text; };
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");

  function eligible(element) {
    if (!(element instanceof HTMLElement) || element.closest('[data-grammarlol-ignore]')) return false;
    if (element.matches('input[type=password], [aria-readonly=true], [aria-disabled=true]')) return false;
    if (/password|one-time-code|cc-/.test(element.getAttribute("autocomplete") || "")) return false;
    return (element instanceof HTMLTextAreaElement && !element.disabled && !element.readOnly)
      || (element instanceof HTMLInputElement && ["text", "search"].includes(element.type) && !element.disabled && !element.readOnly)
      || (element.isContentEditable && !element.querySelector('input[type=password]'));
  }
  function editor() {
    let element = document.activeElement;
    if (!eligible(element)) return null;
    while (element.parentElement?.isContentEditable) element = element.parentElement;
    return element;
  }
  function textOf(element) { return "value" in element ? element.value : element.textContent; }
  function docsSnapshot() {
    const lines = [...document.querySelectorAll('svg rect[aria-label][data-font-css]')].filter(e => {
      const box = e.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
    });
    let text = "", entries = [];
    for (const node of lines) {
      const value = node.getAttribute("aria-label") || "";
      if (!value.trim()) continue;
      entries.push({ node, start: text.length, end: text.length + value.length, text: value });
      text += value + "\n";
    }
    return text.trim() ? { element: document, text, entries, paragraphs: new Set(entries.map(e => e.node.closest('g[role="paragraph"]'))).size, docs: true } : null;
  }
  function snapshot() {
    if (isDocs) return docsSnapshot();
    const element = editor();
    return element ? { element, text: textOf(element), docs: false } : null;
  }
  function stillCurrent(saved) {
    if (!saved || stopped) return false;
    const now = snapshot();
    return now && now.element === saved.element && now.text === saved.text;
  }
  function domRange(element, start, end) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node, offset = 0, begun = false;
    while ((node = walker.nextNode())) {
      const length = node.data.length;
      if (!begun && start <= offset + length) { range.setStart(node, start - offset); begun = true; }
      if (begun && end <= offset + length) { range.setEnd(node, end - offset); return range; }
      offset += length;
    }
    return null;
  }
  function inputRects(element, start, end) {
    const mirror = document.createElement("div"), css = getComputedStyle(element), box = element.getBoundingClientRect();
    for (const property of ["font", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "wordSpacing", "padding", "border", "boxSizing", "textAlign", "textIndent", "direction"]) mirror.style[property] = css[property];
    Object.assign(mirror.style, { position:"fixed", left:box.x+"px", top:box.y+"px", width:box.width+"px", height:box.height+"px", whiteSpace:element instanceof HTMLTextAreaElement ? "pre-wrap" : "pre", overflowWrap:"break-word", overflow:"hidden", visibility:"hidden", pointerEvents:"none" });
    const marker = document.createElement("span");
    mirror.append(document.createTextNode(element.value.slice(0,start)), marker, document.createTextNode(element.value.slice(end)));
    marker.textContent = element.value.slice(start,end) || "\u200b";
    document.documentElement.append(mirror);
    mirror.scrollTop = element.scrollTop; mirror.scrollLeft = element.scrollLeft;
    const rects = [...marker.getClientRects()].map(r=>({x:r.x,y:r.y,width:r.width,height:r.height})).filter(r=>r.y >= box.y && r.y+r.height <= box.bottom && r.x < box.right);
    mirror.remove(); return rects;
  }
  function docsRange(saved, suggestion) {
    const line = saved.entries.find(e => suggestion.start >= e.start && suggestion.end <= e.end);
    if (!line || !line.node.isConnected || line.node.getAttribute("aria-label") !== line.text) return null;
    const box = line.node.getBoundingClientRect();
    ctx.font = line.node.getAttribute("data-font-css");
    const full = ctx.measureText(line.text).width;
    if (!full) return null;
    const scale = box.width / full;
    const left = ctx.measureText(line.text.slice(0, suggestion.start-line.start)).width * scale;
    const right = ctx.measureText(line.text.slice(0, suggestion.end-line.start)).width * scale;
    return { x:box.x+left, y:box.y, width:Math.max(1,right-left), height:box.height };
  }
  function rectangles(saved, suggestion) {
    if (saved.docs) { const box = docsRange(saved,suggestion); return box ? [box] : []; }
    if ("value" in saved.element) return inputRects(saved.element,suggestion.start,suggestion.end);
    return [...(domRange(saved.element,suggestion.start,suggestion.end)?.getClientRects() || [])];
  }
  function validSuggestion(text, suggestion) {
    return Number.isInteger(suggestion.start) && Number.isInteger(suggestion.end) && suggestion.start >= 0
      && suggestion.end >= suggestion.start && suggestion.end <= text.length
      && typeof suggestion.replacement === "string" && text.slice(suggestion.start,suggestion.end) === suggestion.original;
  }
  let hoverRegions = [], hoverTarget = null, hoverTimer, closeTimer, activeSuggestion = null;
  function hideCard() {
    clearTimeout(hoverTimer); clearTimeout(closeTimer);
    hoverTarget = null; activeSuggestion = null; card.hidden = true;
  }
  function keepCard() { clearTimeout(closeTimer); closeTimer = null; }
  function leaveCard() {
    clearTimeout(hoverTimer); hoverTarget = null;
    if (!closeTimer) closeTimer = setTimeout(hideCard, 300);
  }
  function hoverSuggestion(region) {
    keepCard();
    if (hoverTarget === region) return;
    clearTimeout(hoverTimer); hoverTarget = region;
    if (activeSuggestion === region.suggestion && !card.hidden) return;
    hoverTimer = setTimeout(() => showCard(region.suggestion, region.box), 180);
  }
  function onPointerMove(event) {
    // Observe the text's bounds without putting a selection-blocking overlay over it.
    if (!card.hidden) {
      const box = card.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) {
        clearTimeout(hoverTimer); hoverTarget = null; keepCard(); return;
      }
    }
    // A small movement while pressing a card button must not cancel its click.
    if (event.buttons) { hideCard(); return; }
    const region = hoverRegions.find(({box}) => event.clientX >= box.x - 2 && event.clientX <= box.x + Math.max(4, box.width) + 2
      && event.clientY >= box.y - 2 && event.clientY <= box.y + box.height + 3);
    if (region) hoverSuggestion(region); else leaveCard();
  }
  const onKeyDown = event => { if (event.key === "Escape") hideCard(); };
  card.onpointerenter = keepCard;
  card.onpointerleave = leaveCard;
  card.onfocusin = keepCard;
  function draw() {
    hoverRegions = [];
    marks.replaceChildren();
    if (!stillCurrent(current)) { hideCard(); return; }
    for (const suggestion of suggestions) {
      if (dismissed.has(JSON.stringify(suggestion))) continue;
      for (const box of rectangles(current,suggestion)) {
        if (box.y < 0 || box.y > innerHeight) continue;
        const mark = document.createElement("button"); mark.className = "mark";
        mark.style.cssText = `left:${box.x}px;top:${box.y+box.height-3}px;width:${Math.max(4,box.width)}px;height:6px`;
        mark.setAttribute("aria-label", `Grammar.lol suggestion: ${suggestion.original || "insert text"}`);
        mark.onpointerdown = e => e.preventDefault();
        mark.onclick = () => showCard(suggestion,box);
        mark.onfocus = () => showCard(suggestion,box);
        hoverRegions.push({ suggestion, box });
        marks.append(mark);
      }
    }
  }
  function showCard(suggestion, box) {
    if (!stillCurrent(current)) return;
    clearTimeout(hoverTimer); keepCard(); activeSuggestion = suggestion;
    card.replaceChildren(); card.hidden = false;
    card.style.left = Math.min(innerWidth-290, Math.max(8,box.x))+"px";
    card.style.top = Math.min(innerHeight-230, box.y+box.height+8)+"px";
    const title = document.createElement("strong"); title.textContent = "Grammar.lol suggestion";
    const original = document.createElement("p"); original.textContent = suggestion.original || "Insert";
    const accept = document.createElement("button"); accept.className="accept"; accept.textContent=suggestion.replacement || "Remove";
    accept.onpointerdown = e => e.preventDefault();
    accept.onclick = () => { void apply(suggestion); };
    const dismiss = document.createElement("button"); dismiss.className="dismiss"; dismiss.textContent="Dismiss";
    dismiss.onpointerdown = e => e.preventDefault();
    dismiss.onclick = () => { dismissed.add(JSON.stringify(suggestion)); hideCard(); draw(); };
    card.append(title,original,accept,dismiss);
  }
  function mouse(type, point, buttons) {
    const target = document.elementFromPoint(point.x,point.y);
    target?.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window,clientX:point.x,clientY:point.y,button:0,buttons}));
  }
  async function docsReplace(saved,suggestion) {
    const box = docsRange(saved,suggestion);
    if (!box || suggestion.start === suggestion.end) throw new Error("This Docs insertion cannot be applied safely yet.");
    host.style.display = "none";
    try {
      const start={x:box.x+0.2,y:box.y+box.height/2}, end={x:box.x+box.width-0.2,y:start.y};
      mouse("mousedown",start,1); mouse("mousemove",end,1); mouse("mouseup",end,0);
      const frame = document.querySelector("iframe.docs-texteventtarget-iframe");
      const target = frame?.contentDocument?.querySelector('[contenteditable=true]');
      if (!target) throw new Error("Google Docs editing surface is unavailable.");
      // Fail closed unless Docs exposes the exact selected text through its copy handler.
      const copy = new DataTransfer();
      target.dispatchEvent(new ClipboardEvent("copy",{bubbles:true,cancelable:true,clipboardData:copy}));
      if (copy.getData("text/plain") !== suggestion.original) throw new Error("Could not verify the Docs selection. No text was replaced.");
      if (!stillCurrent(saved)) throw new Error("Document changed. Wait for a fresh suggestion.");
      const paste = new DataTransfer(); paste.setData("text/plain",suggestion.replacement);
      target.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:paste}));
    } finally { host.style.display = ""; }
  }
  async function apply(suggestion) {
    const saved = current;
    if (!stillCurrent(saved) || !validSuggestion(saved.text,suggestion)) { setStatus("Text changed; checking again."); queue(); return; }
    hideCard();
    try {
      if (saved.docs) await docsReplace(saved,suggestion);
      else {
        const element = saved.element;
        element.focus();
        if ("value" in element) element.setSelectionRange(suggestion.start,suggestion.end);
        else {
          const range = domRange(element,suggestion.start,suggestion.end);
          if (!range) throw new Error("Text selection is unavailable.");
          const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        }
        if (!document.execCommand("insertText",false,suggestion.replacement)) throw new Error("This editor did not accept the correction.");
      }
      const expected = saved.text.slice(0,suggestion.start)+suggestion.replacement+saved.text.slice(suggestion.end);
      let matches = false;
      // Docs updates its annotation layer asynchronously after the edit.
      // Observe completion only; never repeat the paste.
      for (let attempt = 0; attempt < 20 && !stopped; attempt++) {
        await new Promise(resolve=>setTimeout(resolve,100));
        const next = snapshot();
        matches = Boolean(next && (saved.docs
          ? next.paragraphs === saved.paragraphs && next.text.replace(/\s+/gu," ").trim() === expected.replace(/\s+/gu," ").trim()
          : next.text === expected));
        if (matches) break;
      }
      if (!matches) throw new Error("Correction could not be verified. Review the text; use Undo if needed.");
      setStatus("Applied. Use the editor’s Undo to revert.");
      checked=""; queue();
    } catch(error) { setStatus(error.message); }
  }
  function queue() {
    revision++; clearTimeout(timer); hideCard(); hoverRegions=[]; marks.replaceChildren();
    timer=setTimeout(check,1000);
  }
  async function check() {
    if (stopped || composing) return;
    if (busy) { timer=setTimeout(check,500); return; }
    const saved=snapshot();
    if (!saved || !saved.text.trim() || saved.text.length>8000) { current=null; setStatus("Waiting for a supported text field."); return; }
    if (current?.element===saved.element && checked===saved.text) { current=saved; draw(); return; }
    const version=revision; busy=true; current=saved; suggestions=[]; dismissed.clear(); checked=saved.text;
    setStatus("Checking…");
    try {
      const result=await chrome.runtime.sendMessage({type:"check",text:saved.text});
      if (version!==revision || !stillCurrent(saved)) return;
      if (!result.ok) throw new Error(result.error);
      suggestions=(result.suggestions || []).filter(s=>validSuggestion(saved.text,s)).slice(0,20);
      setStatus(suggestions.length ? `${suggestions.length} suggestions` : "No corrections found.");
      draw();
    } catch(error) { if(version===revision) setStatus(error.message || "Connection failed."); }
    finally { busy=false; if(version!==revision) checked=""; }
  }
  const onComposeStart=()=>{composing=true;revision++;hideCard();hoverRegions=[];marks.replaceChildren();};
  const onComposeEnd=()=>{composing=false;queue();};
  const onFocus=event=>{if(event.target!==host && !stillCurrent(current)) queue();};
  const onScroll=()=>{hideCard();if(isDocs) queue();else draw();};
  document.addEventListener("pointermove",onPointerMove,true);
  document.documentElement.addEventListener("pointerleave",leaveCard);
  document.addEventListener("keydown",onKeyDown,true);
  document.addEventListener("input",queue,true);
  document.addEventListener("focusin",onFocus,true);
  document.addEventListener("compositionstart",onComposeStart,true);
  document.addEventListener("compositionend",onComposeEnd,true);
  window.addEventListener("scroll",onScroll,true);
  window.addEventListener("resize",onScroll);
  let lastDocs="";
  const poll=isDocs ? setInterval(()=>{
    const next=docsSnapshot()?.text || "";
    if(next!==lastDocs){lastDocs=next;queue();}
  },500) : null;
  const listener=message=>{if(message?.type==="stop") stop();};
  chrome.runtime.onMessage.addListener(listener);
  function stop() {
    hideCard(); hoverRegions=[];
    document.removeEventListener("pointermove",onPointerMove,true);
    document.documentElement.removeEventListener("pointerleave",leaveCard);
    document.removeEventListener("keydown",onKeyDown,true);
    stopped=true;revision++;clearTimeout(timer);clearInterval(poll);host.remove();
    document.removeEventListener("input",queue,true);document.removeEventListener("focusin",onFocus,true);
    document.removeEventListener("compositionstart",onComposeStart,true);document.removeEventListener("compositionend",onComposeEnd,true);
    window.removeEventListener("scroll",onScroll,true);window.removeEventListener("resize",onScroll);
    chrome.runtime.onMessage.removeListener(listener);
  }
  globalThis.__grammarLolStop=stop;
  queue();
})();
