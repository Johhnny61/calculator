const { Scenes, Markup } = require('telegraf');
const { loadUsers, saveUsers } = require('../utils/userManagement');
const getMainMenuKeyboard = require('../keyboards/mainMenuKeyboard');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const scene = new Scenes.BaseScene('adminPanel');

// Универсальная функция безопасного редактирования сообщения
async function safeEdit(ctx, text, extra) {
  const messageToEdit = ctx.scene.state.mainMessage;

  if (messageToEdit && typeof messageToEdit === 'object' && 'message_id' in messageToEdit) {
    try {
      await ctx.telegram.editMessageText(
        ctx.chat.id,
        messageToEdit.message_id,
        undefined, // inline_message_id is undefined for regular messages
        text,
        extra
      );
    } catch (e) {
      console.error('Не удалось отредактировать существующее сообщение в adminScene, отправляю новое:', e);
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  } else {
    console.warn('Не найдено действительное mainMessage в adminScene, отправляю новое сообщение.');
    const newMsg = await ctx.reply(text, extra);
    ctx.scene.state.mainMessage = newMsg;
  }
}

// Клавиатура админ-меню
const getAdminMenuKeyboard = () => Markup.inlineKeyboard([
  [{ text: '👥 Просмотреть пользователей', callback_data: 'view_users' }],
  [{ text: '🔙 В главное меню', callback_data: 'to_menu' }]
]);

scene.enter(async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      console.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }

  // Всегда отправляем новое сообщение при входе в сцену админ-панели
  const msg = await ctx.reply(
    '🛠️ Админ панель:',
    getAdminMenuKeyboard()
  );
  ctx.scene.state.mainMessage = msg;
});

scene.action('view_users', async (ctx) => {
  await ctx.answerCbQuery();
  const users = loadUsers();
  let userListText = `👥 *Список пользователей:*
`;
  if (users.length === 0) {
    userListText += 'Нет зарегистрированных пользователей.';
  } else {
    users.forEach(user => {
      userListText += `
*ID:* ${user.id}
*Имя:* ${user.first_name || user.username || 'N/A'}
*Роль:* ${user.role || 'N/A'}
*Статус:* ${user.status || 'N/A'}
`;
    });
  }
  
  // Отправляем список пользователей и кнопки управления
  await safeEdit(
    ctx,
    userListText,
    Markup.inlineKeyboard([
      ...users.map(user => [
        Markup.button.callback(`Изменить роль ${user.id}`, `edit_role_${user.id}`),
        Markup.button.callback(`Удалить ${user.id}`, `delete_user_${user.id}`)
      ]),
      [{ text: '🔙 В админ меню', callback_data: 'back_to_admin_menu' }]
    ])
  );
});

scene.action(/^edit_role_(.+)$/, async (ctx) => {
  const userIdToEdit = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  ctx.scene.state.editingUserId = userIdToEdit;
  await safeEdit(
    ctx,
    `Введите новую роль для пользователя ${userIdToEdit} (guest, fabric, customer, supplier, admin):`,
    Markup.inlineKeyboard([[{ text: '❌ Отмена', callback_data: 'cancel_edit_role' }]])
  );
  ctx.scene.state.waitingForRole = true;
});

scene.action(/^delete_user_(.+)$/, async (ctx) => {
  const userIdToDelete = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();

  const users = loadUsers();
  const userIndex = users.findIndex(u => u.id === userIdToDelete);

  if (userIndex !== -1) {
    users.splice(userIndex, 1);
    saveUsers(users);
    await safeEdit(
      ctx,
      `Пользователь ${userIdToDelete} успешно удален.`, 
      getAdminMenuKeyboard()
    );
  } else {
    await safeEdit(
      ctx,
      `Пользователь ${userIdToDelete} не найден.`, 
      getAdminMenuKeyboard()
    );
  }
});

scene.action('cancel_edit_role', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.editingUserId = undefined;
  ctx.scene.state.waitingForRole = false;
  await safeEdit(
    ctx,
    'Действие отменено. 🛠️ Админ панель:',
    getAdminMenuKeyboard()
  );
});

scene.on('text', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      console.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }

  if (ctx.scene.state.waitingForRole && ctx.scene.state.editingUserId) {
    const newRole = ctx.message.text.trim().toLowerCase();
    const validRoles = ['guest', 'fabric', 'customer', 'supplier', 'admin'];

    if (validRoles.includes(newRole)) {
      const users = loadUsers();
      const userIndex = users.findIndex(u => u.id === ctx.scene.state.editingUserId);

      if (userIndex !== -1) {
        users[userIndex].role = newRole;
        users[userIndex].status = 'approved'; // Если роль меняется, считаем пользователя одобренным
        saveUsers(users);
        await ctx.deleteMessage(); // Удаляем сообщение пользователя с ролью
        await safeEdit(
          ctx,
          `Роль пользователя ${ctx.scene.state.editingUserId} успешно изменена на ${newRole}.`,
          getAdminMenuKeyboard()
        );
        // Отправляем уведомление пользователю, если его роль изменилась
        try {
          await ctx.telegram.sendMessage(
            ctx.scene.state.editingUserId,
            `🎉 Ваша роль в боте изменена на *${newRole.charAt(0).toUpperCase() + newRole.slice(1)}*. Теперь вы можете пользоваться всеми функциями.`, 
            { parse_mode: 'Markdown', ...getMainMenuKeyboard(newRole === 'admin') }
          );
        } catch (e) {
          console.warn(`Не удалось уведомить пользователя ${ctx.scene.state.editingUserId} об изменении роли:`, e);
        }
      } else {
        await ctx.deleteMessage(); // Удаляем сообщение пользователя
        const errorMsg = await ctx.reply('Пользователь не найден.');
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      }
    } else {
      await ctx.deleteMessage(); // Удаляем сообщение пользователя
      const errorMsg = await ctx.reply('Некорректная роль. Допустимые роли: guest, fabric, customer, supplier, admin.');
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.editingUserId = undefined;
    ctx.scene.state.waitingForRole = false;
  } else {
    // Неожиданный текстовый ввод
    await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.');
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

scene.action('back_to_admin_menu', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '🛠️ Админ панель:',
    getAdminMenuKeyboard()
  );
});

scene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  // Удаляем сообщение сцены админ-панели
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      console.warn('Не удалось удалить сообщение сцены adminPanel при выходе в меню:', e);
    }
  }
  // Отправляем новое главное меню
  const userId = ctx.from.id;
  const users = loadUsers();
  const user = users.find(u => u.id === userId);
  const isAdmin = user && user.id === ADMIN_ID;

  const newMainMenuMsg = await ctx.reply('Главное меню:', getMainMenuKeyboard(isAdmin));
  ctx.session.mainMessage = newMainMenuMsg;

  ctx.scene.leave();
});

module.exports = scene; 