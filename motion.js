/* ---------------------------------------------------------------------------
   Reveal on scroll.

   Sections come up as they enter the viewport, and pages cross fade into each
   other where the browser supports cross-document view transitions (that part
   is CSS only, in styles.css).

   Nothing here is load bearing. The rule that hides a section before it is in
   view lives inside @media (scripting: enabled) in styles.css, so a visitor
   with scripts blocked sees the whole page, and prefers-reduced-motion shows
   everything at once. If this file never loads, the browser still considers
   scripting enabled and the sections would stay hidden, so the observer adds
   the class to anything already on screen in its first callback, which runs a
   frame after load.
   --------------------------------------------------------------------------- */
(function () {
  'use strict';

  var sections = document.querySelectorAll('main > section');
  if (!sections.length) return;

  function showAll() {
    for (var i = 0; i < sections.length; i++) sections[i].classList.add('in');
  }

  if (!('IntersectionObserver' in window)) { showAll(); return; }

  var io = new IntersectionObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].isIntersecting) {
        entries[i].target.classList.add('in');
        io.unobserve(entries[i].target);
      }
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });

  for (var k = 0; k < sections.length; k++) io.observe(sections[k]);
})();
