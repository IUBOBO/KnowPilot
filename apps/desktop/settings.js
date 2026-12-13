const form = document.querySelector('form');
const status = document.getElementById('status');
form.addEventListener('submit', async event => {
  event.preventDefault();
  status.textContent = '正在连接…';
  try {
    await window.knowpilotDesktop.connect(document.getElementById('origin').value.trim());
  } catch {
    status.textContent = '连接失败，请核对服务器地址和网络。可使用 HTTPS 或本机 HTTP 地址。';
  }
});
