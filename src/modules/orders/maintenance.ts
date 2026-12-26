import { expireDueOrders } from "@/modules/orders/orders";
import { reconcileAll } from "@/modules/orders/reconcile";

// The five-minute job: handle reservations whose time is up, then check every live event.
export async function runMaintenance(now = new Date()) {
  const expiry = { released: 0, awaitingVerification: 0 };
  for (let i = 0; i < 10; i++) {
    const r = await expireDueOrders(now);
    expiry.released += r.released;
    expiry.awaitingVerification += r.awaitingVerification;
    if (r.released + r.awaitingVerification < 100) break;
  }
  return { expiry, reconciliation: await reconcileAll(now) };
}
