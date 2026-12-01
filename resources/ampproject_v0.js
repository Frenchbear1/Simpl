// Simpl stand-in for the AMP runtime: reveals the page content AMP would show.
(function () {
  "use strict";
  const head = document.head || document.documentElement;
  const style = document.createElement("style");
  style.textContent = "html,body{opacity:1!important;visibility:visible!important;animation:none!important}";
  head.appendChild(style);
})();
