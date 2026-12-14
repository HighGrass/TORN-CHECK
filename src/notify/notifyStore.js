// Coleções: notify_config (_id = guildId), notify_subscribers (_id = guildId:userId)
let config, subs;

async function init(db) {
  config = db.collection("notify_config");
  subs = db.collection("notify_subscribers");
  await config.createIndex({ messageId: 1 });
  await subs.createIndex({ guildId: 1, mode: 1 });
  // Uma só vez: quem escolheu "Sometimes" num fuso não americano passa para o "Sometimes (Europe)".
  for (const c of await config.find({ regions: { $ne: true } }).toArray()) {
    if (!/^(America|Pacific)\//.test(c.timezone)) {
      await subs.updateMany({ guildId: c._id, mode: "day" }, { $set: { mode: "day_eu" } });
    }
    await config.updateOne({ _id: c._id }, { $set: { regions: true, applied: null } });
  }
}

const key = (guildId, userId) => `${guildId}:${userId}`;

module.exports = {
  init,
  getConfig: (guildId) => config.findOne({ _id: guildId }),
  getConfigByMessage: (messageId) => config.findOne({ messageId }),
  listConfigs: () => config.find({}, { projection: { _id: 1 } }).toArray(),
  // applied: null obriga o loop a voltar a aplicar o estado atual
  saveConfig: (guildId, cfg) => config.updateOne({ _id: guildId }, { $set: { ...cfg, regions: true, applied: null } }, { upsert: true }),
  setApplied: (guildId, applied) => config.updateOne({ _id: guildId }, { $set: { applied } }),
  saveSubscriber: (guildId, userId, mode) =>
    subs.updateOne({ _id: key(guildId, userId) }, { $set: { guildId, userId, mode } }, { upsert: true }),
  removeSubscriber: (guildId, userId) => subs.deleteOne({ _id: key(guildId, userId) }),
  removeSubscribers: (guildId, userIds) => subs.deleteMany({ _id: { $in: userIds.map((u) => key(guildId, u)) } }),
  daySubscribers: (guildId, mode) => subs.find({ guildId, mode }, { projection: { userId: 1 } }).toArray()
};
