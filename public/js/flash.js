(function () {
  document.querySelectorAll('.flash[data-autohide]').forEach((el) => {
    const ms = Number(el.dataset.autohide) || 5000;
    setTimeout(() => {
      el.classList.add('flash-hide');
      setTimeout(() => el.remove(), 400);
    }, ms);
  });
})();
