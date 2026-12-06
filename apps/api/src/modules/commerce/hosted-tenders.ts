import type { AppDeps } from "../../app";
import { type PaymentGateways, paymentGateways } from "../../payments/registry";
import type { PaymentGateway } from "../../payments/types";

const registries = new WeakMap<AppDeps, PaymentGateways>();
/** Active gateway for new payments plus every configured provider for the ones they hold. */
export function gatewaysFor(deps: AppDeps): PaymentGateways {
  let registry = registries.get(deps);
  if (!registry) {
    registry = paymentGateways(deps.config.payments, deps.paymentGateway);
    registries.set(deps, registry);
  }
  return registry;
}

export function gatewayFor(deps: AppDeps) {
  return gatewaysFor(deps).active;
}

export function bizumAvailable(gateway: PaymentGateway | null) {
  return Boolean(gateway?.supportsBizum);
}

export function checkoutBankTenders(_deps: AppDeps, gateway: PaymentGateway | null) {
  return gateway
    ? {
        bankTenders: {
          card: true,
          bizum: bizumAvailable(gateway),
          generation: _deps.config.syncReplicaGeneration,
        },
      }
    : {};
}
