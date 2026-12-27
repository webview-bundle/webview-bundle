const backButton = document.getElementById('back-button');

backButton.addEventListener('click', () => {
  history.back();
});
