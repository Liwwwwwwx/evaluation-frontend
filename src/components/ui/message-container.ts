// 原生模态框在浏览器顶层。移动同一个挂载点，让保存提示在关窗和跳页时仍然可见。
let host: HTMLDivElement | undefined;
const dialogs: HTMLDialogElement[] = [];

export function messageContainer() {
  host ??= document.createElement("div");
  const parent = dialogs.findLast(dialog => dialog.isConnected && dialog.open) || document.body;
  if (host.parentNode !== parent) parent.appendChild(host);
  return host;
}

export function registerMessageDialog(dialog: HTMLDialogElement) {
  dialogs.push(dialog);
  messageContainer();
  return () => {
    const index = dialogs.lastIndexOf(dialog);
    if (index !== -1) dialogs.splice(index, 1);
    messageContainer();
  };
}
