const { query } = require('../db');
const logger = require('./logger');

// loadUsers теперь будет загружать пользователей из базы данных
async function loadUsers() {
  try {
    const res = await query('SELECT id, telegram_username, name, phone_number, source, added_by_admin_id, is_admin, is_approved FROM users');
    return res.rows.map(row => ({
      id: row.id,
      telegram_username: row.telegram_username,
      name: row.name,
      phoneNumber: row.phone_number,
      source: row.source,
      addedBy: row.added_by_admin_id, // Убедитесь, что это поле соответствует полю в вашей таблице users (snake_case vs camelCase)
      isAdmin: row.is_admin,
      isApproved: row.is_approved
    }));
  } catch (error) {
    logger.error('Failed to load users from DB:', error);
    return [];
  }
}

// addUser теперь добавляет/обновляет пользователя в базе данных
async function addUser(user) {
  try {
    await query(`
      INSERT INTO users(id, telegram_username, name, phone_number, source, added_by_admin_id, is_admin, is_approved, photo_file_id)
      VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (id) DO UPDATE SET
        telegram_username = EXCLUDED.telegram_username,
        name = EXCLUDED.name,
        phone_number = EXCLUDED.phone_number,
        source = EXCLUDED.source,
        added_by_admin_id = EXCLUDED.added_by_admin_id,
        is_admin = EXCLUDED.is_admin,
        is_approved = EXCLUDED.is_approved,
        photo_file_id = EXCLUDED.photo_file_id,
        updated_at = CURRENT_TIMESTAMP
    `, [
      user.id,
      user.telegram_username || null, 
      user.name || null,
      user.phoneNumber || null,
      user.source || null,
      user.addedBy || null,
      user.isAdmin || false,
      user.isApproved || false,
      user.photo_file_id || null
    ]);
    logger.info(`User ${user.id} added/updated in DB.`);
    return true;
  } catch (error) {
    logger.error(`Error adding/updating user ${user.id} to DB:`, error);
    return false;
  }
}

// findUser теперь ищет пользователя в базе данных
async function findUser(userId) {
  try {
    const res = await query('SELECT id, telegram_username, name, phone_number, source, added_by_admin_id, is_admin, is_approved, subscription_type, subscription_end_date, photo_file_id FROM users WHERE id = $1', [userId]);
    if (res.rows.length > 0) {
      const row = res.rows[0];
      return {
        id: row.id,
        telegram_username: row.telegram_username,
        name: row.name,
        phoneNumber: row.phone_number,
        source: row.source,
        addedBy: row.added_by_admin_id,
        isAdmin: row.is_admin,
        isApproved: row.is_approved,
        subscriptionType: row.subscription_type,
        subscriptionEndDate: row.subscription_end_date,
        photo_file_id: row.photo_file_id
      };
    }
    return null;
  } catch (error) {
    logger.error(`Error finding user ${userId} in DB:`, error);
    return null;
  }
}

// deleteUser теперь удаляет пользователя из базы данных
async function deleteUser(userId) {
  try {
    await query('DELETE FROM users WHERE id = $1', [userId]);
    logger.info(`User ${userId} deleted from DB.`);
    return true;
  } catch (error) {
    logger.error(`Error deleting user ${userId} from DB:`, error);
    return false;
  }
}

async function findAllUsers() {
  try {
    const res = await query('SELECT id, telegram_username, name, phone_number, source, role, added_by_admin_id, is_admin, is_approved FROM users ORDER BY created_at DESC');
    return res.rows.map(row => ({
      id: row.id,
      telegram_username: row.telegram_username,
      name: row.name,
      phoneNumber: row.phone_number,
      source: row.source,
      role: row.role,
      addedBy: row.added_by_admin_id,
      isAdmin: row.is_admin,
      isApproved: row.is_approved
    }));
  } catch (error) {
    logger.error('Ошибка при получении всех пользователей из БД:', error);
    return [];
  }
}

async function findAllApprovedUsers() {
  const res = await query('SELECT id FROM users WHERE is_approved = true AND is_admin = false');
  return res.rows.map(row => row.id);
}

async function updateUserApproval(userId, isApproved, role, addedBy, isAdmin = false) {
  try {
    await query(`
      UPDATE users
      SET is_approved = $1,
          source = $2,
          added_by_admin_id = $3,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $4
    `, [isApproved, role, addedBy, userId]);
    logger.info(`User ${userId} approval status set to ${isApproved} with type ${role}.`);
    return true;
  } catch (error) {
    logger.error(`Error updating user ${userId} approval status:`, error);
    return false;
  }
}

async function denyUserRequest(userId) {
  try {
    await query(`
      UPDATE users
      SET is_approved = FALSE,
          source = NULL, -- Очищаем источник при отклонении
          added_by_admin_id = NULL, -- Очищаем админа, который добавил
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
    `, [userId]);
    logger.info(`User ${userId} request denied.`);
    return true;
  } catch (error) {
    logger.error(`Error denying user ${userId} request:`, error);
    return false;
  }
}

module.exports = {
  loadUsers,
  addUser,
  findUser,
  deleteUser,
  findAllUsers,
  findAllApprovedUsers,
  updateUserApproval,
  denyUserRequest
};