const { createBoardCommand } = require('../boardCommand');

// ManageMessages: o canal é limpo em cada arranque do bot.
module.exports = createBoardCommand('topprime', 'Prime Top', {
  description: 'Manage the Prime top deals channel (moderators)',
  extraPermissions: ['ManageMessages'],
});
