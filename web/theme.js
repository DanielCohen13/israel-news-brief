// Applies the saved light/dark choice before the page paints.
try { var t = localStorage.getItem('inb.theme'); if (t && t !== 'auto') document.documentElement.dataset.theme = t; } catch (e) {}
