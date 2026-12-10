const { createBoardCommand } = require('../boardCommand');

// ManageMessages: o canal é limpo em cada arranque do bot.
module.exports = createBoardCommand('trends', 'Trends', {
  description: 'Manage the trending deals channel (moderators)',
  extraPermissions: ['ManageMessages'],
});
