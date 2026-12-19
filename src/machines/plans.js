// Scan Machines: each machine gives a personal scan 10 Torn API requests/min (about 10 items per cycle).
// A machine is rented for 30 days with the balance, like the plans. Prime already includes ONE machine.
const { PERIOD_MS } = require("../subscriptions/plans");

const MACHINE = {
  price: 300_000,          // per machine, per 30 days
  max: 5,                  // max machines per user (the Prime one counts)
  rpm: 10,                 // Torn requests per minute per machine
  primeIncluded: 1,        // machines included while Prime is active
  periodMs: PERIOD_MS,
};

module.exports = { MACHINE };
