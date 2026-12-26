export type GatewayRecord = {
  status?: string;
  tran_id?: string;
  amount?: string | number;
  currency?: string;
  risk_level?: string;
  val_id?: string;
};

export function validGatewayPayment(data: GatewayRecord, id: string, cents: number) {
  return (
    ['VALID', 'VALIDATED'].includes(data.status || '') &&
    data.tran_id === id &&
    (typeof data.amount === 'string' || typeof data.amount === 'number') &&
    /^\d+(?:\.\d{1,2})?$/.test(String(data.amount)) &&
    Math.round(Number(data.amount) * 100) === cents &&
    data.currency === 'BDT' &&
    String(data.risk_level) === '0'
  );
}
