// Keep the static fallback and update an already open page at the next deadline.
(() => {
  const pastList = document.querySelector('[data-past-list]');
  const openList = document.querySelector('[data-open-list]');
  const partialList = document.querySelector('[data-partial-list]');
  const pastAtBuild = Number(document.querySelector('[data-count="past"]')?.textContent || 0);
  const limit = Number(openList?.dataset.limit || Infinity);
  let moved = 0;
  let timer;

  function reconcile(list, now, max = Infinity) {
    let count = 0;
    for (const row of Array.from(list?.children || [])) {
      if (row.dataset.closesAt && Number(row.dataset.closesAt) <= now) {
        row.hidden = false;
        if (pastList) pastList.append(row);
        else row.remove();
        moved++;
      } else {
        row.hidden = ++count > max;
      }
    }
    return count;
  }

  function update() {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const element of document.querySelectorAll('[data-closes-at]')) {
      const cutoff = Number(element.dataset.closesAt);
      if (cutoff > now) {
        next = Math.min(next, cutoff);
      } else if (cutoff <= now && element.hasAttribute('data-ended-text')) {
        if (element.textContent !== element.dataset.endedText) element.textContent = element.dataset.endedText;
        element.classList.remove('dl');
      }
    }

    if (openList) {
      const open = reconcile(openList, now, limit);
      const partial = reconcile(partialList, now);
      const counts = {open, partial, featured: Math.min(open, limit), past: pastAtBuild + moved};
      for (const label of document.querySelectorAll('[data-count]')) {
        if (Object.hasOwn(counts, label.dataset.count)) label.textContent = counts[label.dataset.count];
      }
      for (const extra of document.querySelectorAll('[data-more-open]')) extra.hidden = open <= limit;
      document.querySelector('[data-empty-open]').hidden = open > 0;
    }
    // Clamp delays longer than the browser's signed 32-bit timeout.
    if (Number.isFinite(next)) timer = setTimeout(update, Math.min(Math.max(0, next - Date.now()), 2147483647));
  }

  update();
  window.addEventListener('monosashi:deadlines', update);
  window.addEventListener('pageshow', update);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) update();
  });
})();
