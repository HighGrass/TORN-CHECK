// ÚNICO sítio que controla a velocidade do bot.
// SPEED é uma percentagem: 100 = normal, 50 = metade, 25 = um quarto. Muda no .env e reinicia.
const num = (v, d, lo, hi) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

// Velocidade definida por /collector speed (guardada na BD) tem prioridade sobre o .env.
let override = null;
const setSpeed = (pct) => { override = pct == null ? null : num(pct, 100, 5, 200); };
const speed = () => (override != null ? override : num(process.env.SPEED, 100, 5, 200)) / 100;

module.exports = {
  num,
  speed,
  setSpeed,
  // pedidos por minuto à API do Torn (nunca passa de 90)
  tornRpm: () => Math.min(90, num(process.env.TORN_RPM, 70, 1, 90) * speed()),
  // fração do limite do weav3r.dev que é usada
  bazaarShare: () => Math.min(1, num(process.env.BAZ_SAFETY, 50, 1, 100) / 100 * speed()),
  // converte um intervalo base (segundos) em milissegundos, ajustado à velocidade
  everyMs: (seconds) => seconds * 1000 / speed(),
  // intervalo base de atualização do Top e do Trends
  boardSeconds: () => num(process.env.CYCLE_SECONDS, 300, 30, 3600),
};
