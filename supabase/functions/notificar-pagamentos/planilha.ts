// Gera a planilha de rateio no modelo de importação do financeiro (mesma lógica do botão
// "Baixar planilha de rateio" em assets/pagamentos.js).
import ExcelJS from "npm:exceljs@4.4.0";

export type Item = { codigo: string; descricao: string };
export type LinhaRateio = { centro_custo: string; conta_contabil: string; valor: number };

const norm = (x: unknown) =>
  String(x ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

export async function gerarPlanilhaRateio(modelo: ArrayBuffer, rateio: LinhaRateio[], contasCad: Item[], centrosCad: Item[]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(modelo);
  // Código repetido no modelo: usa a linha cujo nome bate com o cadastro
  const lista = (nome: string, cad: Item[]) => {
    const m: Record<string, string> = {};
    const ws = wb.getWorksheet(nome);
    ws?.eachRow((row, i) => {
      if (i === 1) return;
      const t = String(row.getCell(1).value ?? "");
      const cod = t.split(" - ")[0].trim();
      if (!cod) return;
      const desc = norm(t.slice(t.indexOf(" - ") + 3)), meu = norm(cad.find((x) => x.codigo === cod)?.descricao);
      if (!m[cod] || (desc === meu && norm(m[cod].slice(m[cod].indexOf(" - ") + 3)) !== meu)) m[cod] = t;
    });
    return m;
  };
  const nomeDe = (cad: Item[], cod: string) => { const x = cad.find((i) => i.codigo === cod); return x ? `${x.codigo} - ${x.descricao}` : cod; };
  const contas = lista("PLANOS DE CONTAS", contasCad), centros = lista("CENTROS DE CUSTO", centrosCad);
  const faltando: string[] = [];
  const ws = wb.getWorksheet("RATEIOS")!;
  for (let i = ws.rowCount; i > 1; i--) ws.spliceRows(i, 1);
  rateio.forEach((r, i) => {
    const ct = contas[r.conta_contabil] || (faltando.push(r.conta_contabil), nomeDe(contasCad, r.conta_contabil));
    const cc = centros[r.centro_custo] || (faltando.push(r.centro_custo), nomeDe(centrosCad, r.centro_custo));
    const row = ws.getRow(i + 2);
    row.getCell(1).value = ct; row.getCell(2).value = cc; row.getCell(3).value = Number(r.valor);
    row.getCell(3).numFmt = '"R$" #,##0.00'; row.commit();
  });
  const out = new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
  return { arquivo: out, faltando: [...new Set(faltando)] };
}
