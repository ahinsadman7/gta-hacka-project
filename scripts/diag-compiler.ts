import { compileRule } from '../src/compiler/compiler.js';

const R1 =
  "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.";

try {
  const rule = compileRule('R-ATO-02', R1);
  console.log(JSON.stringify(rule, null, 2));
} catch (err) {
  console.log('ERROR:', (err as Error).message);
}
