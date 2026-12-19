// /plansedit: edita o texto da loja de planos (descrição e as 3 colunas) num formulário. Atualiza a mensagem já publicada.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require("discord.js");
const subs = require("../subscriptions/store");
const { buildEmbed, defaultText } = require("../subscriptions/ui");
const { requireModerator } = require("../permissions");
const { applyEmbedOptions } = require("../embedOptions");

const MODAL_ID = "planstext:";
const COL_MAX = 1000; // limite de um campo do embed é 1024

const input = (id, label, max, value) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Paragraph).setMaxLength(max).setRequired(false);
  if (value) t.setValue(String(value).slice(0, max));
  return new ActionRowBuilder().addComponents(t);
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName("plansedit").setDescription("Edit the text of the plans shop (description and the 3 columns)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addBooleanOption((o) => o.setName("reset").setDescription("Fill the form with the default text instead of the current one")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const cfg = await subs.getGuildConfig(i.guildId).catch(() => null);
    const t = !i.options.getBoolean("reset") && cfg && cfg.text && Array.isArray(cfg.text.cols) ? cfg.text : defaultText();
    const c = (n) => `Column ${n} (1st line = title)`;
    return i.showModal(new ModalBuilder().setCustomId(MODAL_ID + i.guildId).setTitle("Plans shop text").addComponents(
      input("description", "Text above the columns (markdown)", 4000, t.description),
      input("c1", c(1), COL_MAX, t.cols[0]),
      input("c2", c(2), COL_MAX, t.cols[1]),
      input("c3", c(3), COL_MAX, t.cols[2])));
  },

  async modal(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerator(i))) return;
    const text = {
      description: i.fields.getTextInputValue("description").trim(),
      cols: ["c1", "c2", "c3"].map((k) => i.fields.getTextInputValue(k).trim()),
    };
    if (text.cols.every((x) => !x)) return i.editReply("❌ At least one column needs text.");
    await subs.saveConfig(i.guildId, { text });

    // Atualiza já a mensagem publicada (mantém o menu de compra e o aspeto escolhido no /plans).
    const cfg = await subs.getGuildConfig(i.guildId).catch(() => null);
    if (cfg && cfg.channelId && cfg.messageId) {
      try {
        const ch = await i.guild.channels.fetch(cfg.channelId);
        const msg = await ch.messages.fetch(cfg.messageId);
        await msg.edit({ embeds: [applyEmbedOptions(buildEmbed(text), cfg.style || {})] });
        return i.editReply(`✅ Saved and updated the message in ${ch}.`);
      } catch (e) {
        console.error("[plansedit] não consegui editar a mensagem:", e.message);
        return i.editReply("✅ Saved, but I couldn't edit the posted message. Run `/plans` again to post it.");
      }
    }
    return i.editReply("✅ Saved. Run `/plans` to post the shop with this text.");
  },
};
