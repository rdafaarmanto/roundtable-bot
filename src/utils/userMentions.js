export const getUserMentions = (message, bot) => {
    return message.content.replace(/<@!?(\d+)>/g, (match, userId) => {
        if (userId === bot) return "";
        
        const member = message.guild?.members.cache.get(userId);
        const user = message.mentions.users.get(userId);
        
        const displayName = member?.displayName ?? user?.globalName ?? user?.username;
        
        return displayName ? `@${displayName}` : match;
    });
};