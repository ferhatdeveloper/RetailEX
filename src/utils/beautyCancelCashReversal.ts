/**
 * Güzellik satış iptalinde kasa geri alma kuralı.
 *
 * Ana satış iptal edilince tahsilat kasadan düşer.
 * Rezervasyon / peşinat (`is_deposit`) iptalde avans olarak kasada kalır.
 */

export function beautyCancelledSaleShouldReverseCash(sale: {
  is_deposit?: boolean | null;
  isDeposit?: boolean | null;
} | null | undefined): boolean {
  if (!sale) return false;
  return sale.is_deposit !== true && sale.isDeposit !== true;
}

export function beautyCancelledMainSaleFiches(
  rows: Array<{
    invoice_number?: string | null;
    invoiceNumber?: string | null;
    is_deposit?: boolean | null;
    isDeposit?: boolean | null;
  }>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of rows) {
    if (!beautyCancelledSaleShouldReverseCash(row)) continue;
    const fiche = String(row.invoice_number ?? row.invoiceNumber ?? '').trim();
    if (!fiche || seen.has(fiche)) continue;
    seen.add(fiche);
    out.push(fiche);
  }
  return out;
}
