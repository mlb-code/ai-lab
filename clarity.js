// Microsoft Clarity (02.10.2026, אישור מאיר): הקלטות ומפות חום של הגולשים. פרויקט "AI Lab" (yrbwz7413b).
// לא נטען בבדיקות אוטומטיות (navigator.webdriver), כמו GA.
// 13.12.2026: גם לא בתצוגה מקומית (localhost / קובץ מהדיסק), כדי שבדיקות לפני העלאה לא ייכנסו לנתונים.
(function () {
  if (navigator.webdriver) return;
  var h = location.hostname;
  if (location.protocol === 'file:' || !h || h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || /\.(localhost|test)$/.test(h)) return;
  (function (c, l, a, r, i, t, y) {
    c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
    t = l.createElement(r); t.async = 1; t.src = "https://www.clarity.ms/tag/" + i;
    y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
  })(window, document, "clarity", "script", "yrbwz7413b");
})();
