const { createBoardCommand } = require('../boardCommand');

// ManageMessages: o canal é limpo em cada arranque do bot.
module.exports = createBoardCommand('trendsprime', 'Prime Trends', {
  description: 'Manage the Prime trending deals channel (moderators)',
  extraPermissions: ['ManageMessages'],
});
