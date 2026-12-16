// The phones place a native gesture layer above the WebView, so tapping a control never activates it.
// Called once with a point as fractions of the visible web view. No native bridge is exposed to the page.
// Return a visible rectangle as fractions too, independent of pixel density and pinch zoom.
(function (x, y) {
  const v = window.visualViewport;
  const w = v?.width || innerWidth, h = v?.height || innerHeight;
  const left = v?.offsetLeft || 0, top = v?.offsetTop || 0;
  const element = document.elementFromPoint(left + x * w, top + y * h);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const path = [];
  let component = '';
  for (let node = element; node; node = node.parentElement) {
    if (!component) {
      // Only public component names and source locations. Never inspect an input's value or component props.
      const key = Object.keys(node).find(k => k.startsWith('__reactFiber$'));
      let fiber = key && node[key];
      const source = fiber?._debugSource;
      for (let i = 0; fiber && i < 20; i++, fiber = fiber.return) {
        const name = fiber.type?.displayName || fiber.type?.name;
        if (typeof name === 'string') {
          component = name + (source?.fileName ? ' · at ' + source.fileName + ':' + source.lineNumber : '');
          break;
        }
      }
    }
    const name = node.localName;
    if (node.id) { path.unshift('#' + CSS.escape(node.id)); break; }
    const siblings = node.parentElement ? Array.from(node.parentElement.children).filter(e => e.localName === name) : [];
    path.unshift(siblings.length > 1 ? name + ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')' : name);
  }
  return {
    name: element.localName, selector: path.join(' > ').slice(0, 1000), component: component.slice(0, 300),
    rect: { x: (rect.x - left) / w, y: (rect.y - top) / h, w: rect.width / w, h: rect.height / h },
  };
})
