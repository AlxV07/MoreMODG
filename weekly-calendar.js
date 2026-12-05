// Flatpickr owns the visible date and Vue's start-date update in the page world.
document.addEventListener('moremodg-weekly-date', () => {
  const input = document.querySelector('#app input.flatpickr-input');
  const date = input?.dataset.moremodgDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) input._flatpickr?.setDate(date, true, 'Y-m-d');
});
