const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') }); 
const { query } = require('./db');
const logger = require('./utils/logger');
const { Pool } = require('pg');

const initialData = require('./initialData');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const queryPool = async (text, params) => {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    logger.info('Executed DB query', { text, duration, rows: res.rowCount });
    return res;
  } catch (err) {
    logger.error('Error executing query', { text, error: err });
    throw err;
  }
};

// Функция для удаления всех таблиц
const dropAllTables = async () => {
  logger.info('Starting to drop all tables...');
  // Порядок важен из-за внешних ключей (foreign keys)
  await queryPool('DROP TABLE IF EXISTS support_tickets CASCADE;');
  await queryPool('DROP TABLE IF EXISTS usd_rate CASCADE;');
  await queryPool('DROP TABLE IF EXISTS accessories CASCADE;');
  await queryPool('DROP TABLE IF EXISTS fabrics CASCADE;');
  await queryPool('DROP TABLE IF EXISTS users CASCADE;');
  await queryPool('DROP TABLE IF EXISTS subcategories CASCADE;');
  await queryPool('DROP TABLE IF EXISTS categories CASCADE;');
  
  // Удаляем устаревшие таблицы, если они существуют
  await queryPool('DROP TABLE IF EXISTS support_requests CASCADE;');
  await queryPool('DROP TABLE IF EXISTS accessories_global CASCADE;');
  await queryPool('DROP TABLE IF EXISTS accessories_user CASCADE;');
  await queryPool('DROP TABLE IF EXISTS fabrics_global CASCADE;');
  await queryPool('DROP TABLE IF EXISTS fabrics_user CASCADE;');

  logger.info('Finished dropping tables.');
};

const setupDatabase = async () => {
  try {
    // Удаляем все таблицы перед созданием
    await dropAllTables();

    // Создание таблицы категорий
    await queryPool(`
      CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL UNIQUE
      );
    `);
    logger.info('Table "categories" created or already exists.');

    // Создание таблицы подкатегорий
    await queryPool(`
      CREATE TABLE IF NOT EXISTS subcategories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
          UNIQUE (name, category_id) -- Предотвращаем дублирование подкатегорий для одной категории
      );
    `);
    logger.info('Table "subcategories" created or already exists.');

    // Создание таблицы пользователей
    await queryPool(`
      CREATE TABLE IF NOT EXISTS users (
          id BIGINT PRIMARY KEY, -- Telegram ID пользователя
          telegram_username VARCHAR(255),
          name VARCHAR(255), -- Имя, взятое из запроса доступа
          phone_number VARCHAR(50),
          photo_file_id VARCHAR(255), -- ID файла фотографии профиля
          source VARCHAR(255), -- Откуда узнал о боте
          added_by_admin_id BIGINT REFERENCES users(id) ON DELETE SET NULL, -- ID администратора, который добавил
          is_admin BOOLEAN DEFAULT FALSE,
          is_approved BOOLEAN DEFAULT FALSE,
          subscription_type VARCHAR(50) DEFAULT 'free',
          subscription_end_date TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    logger.info('Table "users" created or already exists.');
    
    // Добавление столбцов для подписки, если их нет (для обратной совместимости, хотя с dropAllTables это уже не так критично)
    await queryPool(`
      DO $$
      BEGIN
          -- Добавляем столбец subscription_type, если его нет
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='subscription_type') THEN
              ALTER TABLE users ADD COLUMN subscription_type VARCHAR(50) DEFAULT 'free';
              RAISE NOTICE 'Column "subscription_type" added to table "users".';
          END IF;
          
          -- Добавляем столбец subscription_end_date, если его нет
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='subscription_end_date') THEN
              ALTER TABLE users ADD COLUMN subscription_end_date TIMESTAMP WITH TIME ZONE;
              RAISE NOTICE 'Column "subscription_end_date" added to table "users".';
          END IF;
      END
      $$;
    `);
    logger.info('Checked and added subscription columns to "users" table.');


    // Создание таблицы тканей
    await queryPool(`
      CREATE TABLE IF NOT EXISTS fabrics (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          price NUMERIC(10, 2) NOT NULL,
          user_id BIGINT REFERENCES users(id) ON DELETE CASCADE, -- Может быть NULL для глобальных тканей
          UNIQUE (name, user_id) -- Уникальность по имени и ID пользователя (или NULL)
      );
    `);
    logger.info('Table "fabrics" created or already exists.');

    // Создание таблицы фурнитуры
    await queryPool(`
      CREATE TABLE IF NOT EXISTS accessories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          price NUMERIC(10, 2) NOT NULL,
          user_id BIGINT REFERENCES users(id) ON DELETE CASCADE, -- Может быть NULL для глобальной фурнитуры
          UNIQUE (name, user_id)
      );
    `);
    logger.info('Table "accessories" created or already exists.');

    // Создание таблицы курса доллара
    await queryPool(`
      CREATE TABLE IF NOT EXISTS usd_rate (
          id SERIAL PRIMARY KEY,
          rate NUMERIC(10, 4) NOT NULL,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    logger.info('Table "usd_rate" created or already exists.');

    // Создание таблицы тикетов в поддержку
    await queryPool(`
      CREATE TABLE IF NOT EXISTS support_tickets (
          id SERIAL PRIMARY KEY,
          user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          user_message TEXT NOT NULL,
          file_id VARCHAR(255) NOT NULL,
          status VARCHAR(50) DEFAULT 'open', -- 'open', 'closed'
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          admin_response TEXT
      );
    `);
    logger.info('Table "support_tickets" created or already exists.');

    // Вставка/Обновление данных
    await insertInitialData();

    logger.info('Database setup and data migration for fabrics completed successfully!');
  } catch (error) {
    logger.error('Error setting up the database:', error);
  } finally {
    await pool.end();
  }
};

const insertInitialData = async () => {
    const adminId = parseInt(process.env.ADMIN_ID, 10);
    const adminUsername = process.env.ADMIN_USERNAME || `admin_${adminId}`;
    const adminName = process.env.ADMIN_NAME || 'Admin';

    logger.info('Inserting initial admin user...');
    await queryPool(`
      INSERT INTO users(id, telegram_username, name, phone_number, source, added_by_admin_id, is_admin, is_approved)
      VALUES($1, $2, $3, NULL, NULL, NULL, TRUE, TRUE)
      ON CONFLICT (id) DO UPDATE SET
        telegram_username = EXCLUDED.telegram_username,
        name = EXCLUDED.name,
        is_admin = EXCLUDED.is_admin,
        is_approved = EXCLUDED.is_approved,
        updated_at = CURRENT_TIMESTAMP
    `, [adminId, adminUsername, adminName]);
    logger.info(`Admin user with ID ${adminId} processed.`);

    logger.info('Inserting initial data for categories and subcategories...');
    for (const category of initialData.categories) {
        const res = await queryPool('INSERT INTO categories(name) VALUES($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id', [category.name]);
        const categoryId = res.rows[0].id;
        logger.info(`Category "${category.name}" processed. ID: ${categoryId}`);
        for (const subcategoryName of category.subcategories) {
            await queryPool('INSERT INTO subcategories(name, category_id) VALUES($1, $2) ON CONFLICT (name, category_id) DO UPDATE SET name = EXCLUDED.name', [subcategoryName, categoryId]);
            logger.info(`Subcategory "${subcategoryName}" processed for category ID: ${categoryId}`);
        }
    }
    logger.info('Categories and subcategories data inserted/updated.');

    logger.info('Inserting initial data for fabrics...');
    for (const fabric of initialData.fabrics) {
        await queryPool('INSERT INTO fabrics(name, price, user_id) VALUES($1, $2, NULL) ON CONFLICT (name, user_id) DO UPDATE SET price = EXCLUDED.price', [fabric.name, fabric.price]);
        logger.info(`Global Fabric "${fabric.name}" processed.`);
    }
    logger.info('Global fabrics data inserted/updated.');

    logger.info('Inserting initial data for accessories...');
    for (const accessory of initialData.accessories) {
        await queryPool('INSERT INTO accessories(name, price, user_id) VALUES($1, $2, NULL) ON CONFLICT (name, user_id) DO UPDATE SET price = EXCLUDED.price', [accessory.name, accessory.price]);
        logger.info(`Global Accessory "${accessory.name}" processed.`);
    }
    logger.info('Global accessories data inserted/updated.');
};

setupDatabase();