// Leitura de código de barras pela câmera (Chrome/Edge no Android e no computador).
// Leitores USB/Bluetooth funcionam como teclado e não precisam disto.
import { h, modal, toast } from "./ui.js";

export const cameraDisponivel = () => "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;

export async function lerPelaCamera() {
  if (!cameraDisponivel()) {
    toast("Leitura pela câmera não é suportada neste navegador. Use o leitor ou digite o código.", "info");
    return null;
  }
  const formatos = (await BarcodeDetector.getSupportedFormats?.()) || undefined;
  const detector = new BarcodeDetector(formatos ? { formats: formatos } : undefined);
  const video = h("video", { class: "scanner-video", playsinline: true, muted: true, autoplay: true });
  let stream, ativo = true, m;
  return new Promise(async (resolve) => {
    const fechar = (valor) => {
      if (!ativo) return;
      ativo = false;
      stream?.getTracks().forEach((t) => t.stop());
      m?.close();
      resolve(valor);
    };
    m = modal("Aponte para o código de barras", h("div", { class: "scanner" }, video, h("div", { class: "scanner-mira" }), h("button", { class: "btn btn-ghost btn-block", onclick: () => fechar(null) }, "Cancelar")), { onClose: () => fechar(null) });
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      video.srcObject = stream;
      await video.play();
    } catch {
      toast("Não foi possível acessar a câmera.", "erro");
      return fechar(null);
    }
    const loop = async () => {
      if (!ativo) return;
      try {
        const [c] = await detector.detect(video);
        if (c?.rawValue) {
          navigator.vibrate?.(80);
          return fechar(c.rawValue.trim());
        }
      } catch {}
      setTimeout(loop, 180);
    };
    loop();
  });
}
