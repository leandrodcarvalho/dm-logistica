import { h, pageHeader, field, toast } from "../ui.js";
import { api } from "../api.js";

export async function render() {
  const cfg = await api.get("/api/config");
  const fator = h("input", { type: "number", step: "0.0001", min: "0.0001", value: cfg.fator_custo_padrao });
  const prefixo = h("input", { value: cfg.prefixo_codigo, maxlength: 8, class: "mono" });
  const motivos = h("textarea", { rows: 10 }, cfg.motivos_pendencia.join("\n"));
  const btn = h("button", { class: "btn btn-primary", type: "submit" }, "Salvar configurações");
  const form = h("form", {
    class: "card form-grid",
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        await api.put("/api/config", { fator_custo_padrao: fator.value, prefixo_codigo: prefixo.value, motivos_pendencia: motivos.value.split("\n").map((s) => s.trim()).filter(Boolean) });
        toast("Configurações salvas.");
      } catch (err) {
        toast(err.message, "erro");
      }
      btn.disabled = false;
    },
  },
    field("Fator de custo padrão para novos lotes", fator, { hint: "Custo de aquisição = valor original × fator. Cada lote pode ter o seu (edite no lote)." }),
    field("Prefixo do código interno", prefixo, { hint: `Exemplo: ${prefixo.value || "GAMA"}-000001. Vale para os próximos recebimentos.` }),
    field("Motivos de pendência (um por linha)", motivos, { full: true, hint: "Aparecem como atalhos na conferência e na ficha da unidade." }),
    h("div", { class: "form-actions field-full" }, btn)
  );
  return h("div", {}, pageHeader("Configurações", "Parâmetros gerais do sistema."), form);
}
