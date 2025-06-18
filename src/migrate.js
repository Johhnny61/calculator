const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') }); 
const { query } = require('./db');
const logger = require('./utils/logger');

// const fabricsData = require('./data/fabrics.json'); // Больше не требуется, данные будут жестко закодированы

async function createTables() {
  try {
    logger.info('Creating database tables...');

    // *** Очистка существующих таблиц перед созданием/обновлением ***
    logger.info('Dropping existing tables if they exist...');
    await query('DROP TABLE IF EXISTS fabrics CASCADE;');
    await query('DROP TABLE IF EXISTS accessories CASCADE;');
    await query('DROP TABLE IF EXISTS users CASCADE;');
    await query('DROP TABLE IF EXISTS usd_rate CASCADE;');
    await query('DROP TABLE IF EXISTS subcategories CASCADE;');
    await query('DROP TABLE IF EXISTS categories CASCADE;');
    logger.info('Finished dropping tables.');
    // *** Конец очистки ***

    // Таблица categories
    await query(`
      CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL UNIQUE
      );
    `);
    logger.info('Table "categories" created or already exists.');

    // Таблица subcategories
    await query(`
      CREATE TABLE IF NOT EXISTS subcategories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
          UNIQUE (name, category_id) -- Предотвращаем дублирование подкатегорий для одной категории
      );
    `);
    logger.info('Table "subcategories" created or already exists.');

    // Таблица users (необходима для внешних ключей)
    await query(`
      CREATE TABLE IF NOT EXISTS users (
          id BIGINT PRIMARY KEY, -- Telegram ID пользователя
          telegram_username VARCHAR(255),
          name VARCHAR(255), -- Имя, взятое из запроса доступа
          phone_number VARCHAR(50),
          source VARCHAR(255), -- Откуда узнал о боте
          added_by_admin_id BIGINT REFERENCES users(id) ON DELETE SET NULL, -- ID администратора, который добавил
          is_admin BOOLEAN DEFAULT FALSE,
          is_approved BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    logger.info('Table "users" created or already exists.');

    // Таблица fabrics
    await query(`
      CREATE TABLE IF NOT EXISTS fabrics (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          price NUMERIC(10, 2) NOT NULL,
          user_id BIGINT, -- Может быть NULL для глобальных тканей, или REFERENCES users(id)
          UNIQUE (name, user_id) -- Уникальность по имени и ID пользователя
      );
    `);
    logger.info('Table "fabrics" created or already exists.');

    // *** Миграция существующей таблицы fabrics ***
    // Этот блок обеспечит корректное состояние схемы, даже если таблица уже существовала.

    // 1. Удаляем старое уникальное ограничение по name, если оно существует
    //    Мы используем DO $$ BEGIN ... END; $$ для условного выполнения SQL.
    await query(`
      DO $$
      BEGIN
          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fabrics_name_key') THEN
              ALTER TABLE fabrics DROP CONSTRAINT fabrics_name_key;
              RAISE NOTICE 'Old unique constraint "fabrics_name_key" dropped.';
          END IF;
      END
      $$;
    `);
    logger.info('Checked and dropped old unique constraint "fabrics_name_key".');

    // 2. Проверяем, существует ли столбец user_id, если нет - добавляем его
    await query(`
      DO $$
      BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='fabrics' AND column_name='user_id') THEN
              ALTER TABLE fabrics ADD COLUMN user_id BIGINT;
              RAISE NOTICE 'Column "user_id" added to table "fabrics".';
          END IF;
      END
      $$;
    `);
    logger.info('Checked and added "user_id" column to "fabrics".');

    // 3. Добавляем новое составное уникальное ограничение UNIQUE (name, user_id)
    await query(`
      DO $$
      BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'fabrics'::regclass AND contype = 'u' AND conkey = ARRAY[ (SELECT attnum FROM pg_attribute WHERE attrelid = 'fabrics'::regclass AND attname = 'name'), (SELECT attnum FROM pg_attribute WHERE attrelid = 'fabrics'::regclass AND attname = 'user_id') ] ) THEN
              ALTER TABLE fabrics ADD CONSTRAINT unique_fabric_name_per_user UNIQUE (name, user_id);
              RAISE NOTICE 'Unique constraint on (name, user_id) added to table "fabrics".';
          END IF;
      END
      $$;
    `);
    logger.info('Checked and added unique constraint on (name, user_id) to "fabrics".');

    // 4. Добавляем внешний ключ к таблице users, если его еще нет
    //    ЭТО ТРЕБУЕТ СУЩЕСТВОВАНИЯ ТАБЛИЦЫ USERS
    await query(`
      DO $$
      BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'fabrics'::regclass AND contype = 'f' AND confrelid = 'users'::regclass) THEN
              ALTER TABLE fabrics ADD CONSTRAINT fk_fabrics_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
              RAISE NOTICE 'Foreign key constraint for user_id added to table "fabrics".';
          END IF;
      END
      $$;
    `);
    logger.info('Checked and added foreign key constraint for user_id to "fabrics".');
    // *** Конец миграции существующей таблицы fabrics ***

    // Таблица accessories
    await query(`
      CREATE TABLE IF NOT EXISTS accessories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          price NUMERIC(10, 2) NOT NULL,
          user_id BIGINT,
          UNIQUE (name, user_id)
      );
    `);
    logger.info('Table "accessories" created or already exists.');

    // *** Миграция существующей таблицы accessories ***
    await query(`
      DO $$
      BEGIN
          -- Удаляем старое уникальное ограничение по name, если оно существует
          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accessories_name_key') THEN
              ALTER TABLE accessories DROP CONSTRAINT accessories_name_key;
              RAISE NOTICE 'Old unique constraint "accessories_name_key" dropped.';
          END IF;
          
          -- Проверяем, существует ли столбец user_id, если нет - добавляем его
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='accessories' AND column_name='user_id') THEN
              ALTER TABLE accessories ADD COLUMN user_id BIGINT;
              RAISE NOTICE 'Column "user_id" added to table "accessories".';
          END IF;
          
          -- Добавляем UNIQUE (name, user_id), если его еще нет.
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'accessories'::regclass AND contype = 'u' AND conkey = ARRAY[ (SELECT attnum FROM pg_attribute WHERE attrelid = 'accessories'::regclass AND attname = 'name'), (SELECT attnum FROM pg_attribute WHERE attrelid = 'accessories'::regclass AND attname = 'user_id') ] ) THEN
              ALTER TABLE accessories ADD CONSTRAINT unique_accessory_name_per_user UNIQUE (name, user_id);
              RAISE NOTICE 'Unique constraint on (name, user_id) added to table "accessories".';
          END IF;
          
          -- Добавляем внешний ключ к таблице users, если его еще нет
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'accessories'::regclass AND contype = 'f' AND confrelid = 'users'::regclass) THEN
              ALTER TABLE accessories ADD CONSTRAINT fk_accessories_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
              RAISE NOTICE 'Foreign key constraint for user_id added to table "accessories".';
          END IF;
      END
      $$;
    `);
    logger.info('Table "accessories" schema updated with user_id and unique constraint (if applicable).');

    // Таблица usd_rate (для курса доллара)
    await query(`
      CREATE TABLE IF NOT EXISTS usd_rate (
          id SERIAL PRIMARY KEY,
          rate NUMERIC(10, 4) NOT NULL,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    logger.info('Table "usd_rate" created or already exists.');

  } catch (err) {
    logger.error('Error creating/updating tables:', err);
    process.exit(1);
  }
}

async function insertInitialData() {
  try {
    logger.info('Inserting initial admin user...');
    const adminId = 1382485635; // Указанный ID администратора
    const adminUsername = 'admin_user'; // Можно изменить на что-то более конкретное, если нужно
    const adminName = 'Администратор';

    await query(`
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

    const categoriesData = [
      {
        name: 'Спортивная одежда',
        subcategories: [
          'Леггинсы / тайтсы',
          'Спортивные шорты',
          'Спортивные кофты / худи',
          'Футболки / майки для спорта',
          'Спортивные костюмы',
          'Компрессионная одежда',
          'Верхняя спортивная одежда (ветровки, жилеты)',
          'Йога-одежда / для фитнеса',
        ],
      },
      {
        name: 'Низ',
        subcategories: [
          'Джинсы',
          'Брюки',
          'Юбки',
          'Шорты',
          'Леггинсы',
          'Капри',
          'Спортивные штаны',
        ],
      },
      {
        name: 'Верхняя одежда',
        subcategories: [
          'Куртки',
          'Пальто',
          'Плащи',
          'Парки',
          'Дублёнки',
          'Шубы',
          'Жилеты утеплённые',
          'Бомберы',
        ],
      },
      {
        name: 'Верх (из лёгкой ткани)',
        subcategories: [
          'Футболки',
          'Майки',
          'Блузки',
          'Рубашки',
          'Топы',
          'Лонгсливы',
          'Туники',
          'Кроп-топы',
        ],
      },
      {
        name: 'Платья и комбинезоны',
        subcategories: [
          'Повседневные платья',
          'Вечерние платья',
          'Сарафаны',
          'Коктейльные платья',
          'Комбинезоны (длинные)',
          'Комбинезоны (короткие)',
          'Платья-рубашки',
        ],
      },
      {
        name: 'Одежда для сна',
        subcategories: [
          'Пижамы',
          'Ночные рубашки',
          'Домашние костюмы',
          'Халаты',
          'Сорочки',
          'Комплекты для сна',
        ],
      },
      {
        name: 'Деловая одежда',
        subcategories: [
          'Блузки / рубашки',
          'Брюки / классические',
          'Юбки-карандаш',
          'Жакеты',
          'Костюмы (брючные, юбочные)',
          'Платья-футляры',
          'Жилеты',
        ],
      },
      {
        name: 'Нательное бельё',
        subcategories: [
          'Трусы',
          'Бюстгальтеры',
          'Комплекты белья',
          'Термобельё',
          'Боди',
          'Майки / топы',
          'Корректирующее бельё',
        ],
      },
    ];

    for (const category of categoriesData) {
      const categoryRes = await query(
        'INSERT INTO categories(name) VALUES($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id',
        [category.name]
      );
      const categoryId = categoryRes.rows[0].id;
      logger.info(`Category "${category.name}" processed. ID: ${categoryId}`);

      for (const subcategoryName of category.subcategories) {
        await query(
          'INSERT INTO subcategories(name, category_id) VALUES($1, $2) ON CONFLICT (name, category_id) DO UPDATE SET name = EXCLUDED.name',
          [subcategoryName, categoryId]
        );
        logger.info(`Subcategory "${subcategoryName}" processed for category ID: ${categoryId}`);
      }
    }
    logger.info('Categories and subcategories data inserted/updated.');

    logger.info('Inserting initial data for fabrics...');
    const defaultFabrics = [
      { name: 'Поплин', price: 2.10 },
      { name: 'Сатин', price: 3.00 },
      { name: 'Бязь', price: 1.80 },
      { name: 'Кулирка', price: 2.80 },
      { name: 'Интерлок', price: 3.20 },
      { name: 'Рибана', price: 2.60 },
      { name: 'Футер 2-х нитка', price: 3.80 },
      { name: 'Футер 3-х нитка', price: 4.50 },
      { name: 'Вискоза', price: 3.20 },
      { name: 'Штапель', price: 2.30 },
      { name: 'Лен', price: 5.50 },
      { name: 'Габардин', price: 3.20 },
      { name: 'Костюмка', price: 4.00 },
      { name: 'Твил', price: 3.20 },
      { name: 'Деним', price: 4.80 },
      { name: 'Вельвет', price: 4.50 },
      { name: 'Атлас', price: 2.40 },
      { name: 'Бархат', price: 5.20 },
      { name: 'Органза', price: 2.50 },
      { name: 'Шифон', price: 2.40 },
      { name: 'Плащёвка', price: 3.50 },
      { name: 'Мембранная ткань', price: 6.50 },
    ];

    for (const fab of defaultFabrics) {
      await query(
        'INSERT INTO fabrics(name, price, user_id) VALUES($1, $2, NULL) ON CONFLICT (name, user_id) DO UPDATE SET price = EXCLUDED.price',
        [fab.name, fab.price]
      );
      logger.info(`Global Fabric "${fab.name}" processed.`);
    }
    logger.info('Global fabrics data inserted/updated.');

    logger.info('Inserting initial data for accessories...');
    const defaultAccessories = [
      { name: 'Пуговицы пластиковые', price: (1 + 5) / 2 },
      { name: 'Пуговицы металлические', price: (3 + 15) / 2 },
      { name: 'Молния (обычная)', price: (5 + 10) / 2 },
      { name: 'Молния (трактор/металл)', price: (15 + 35) / 2 },
      { name: 'Лента репсовая', price: (5 + 15) / 2 },
      { name: 'Лента косая бейка', price: (3 + 7) / 2 },
      { name: 'Липучка (велкро)', price: (8 + 15) / 2 },
      { name: 'Резинка бельевая', price: (3 + 8) / 2 },
      { name: 'Резинка широкая', price: (8 + 20) / 2 },
      { name: 'Крючки и петли', price: (2 + 6) / 2 },
      { name: 'Кнопки (металл/пластик)', price: (2 + 8) / 2 },
      { name: 'Люверсы', price: (3 + 10) / 2 },
      { name: 'Заклёпки', price: (3 + 12) / 2 },
      { name: 'Шнур (х/б или синтетика)', price: (5 + 12) / 2 },
      { name: 'Шнурки готовые', price: (10 + 25) / 2 },
      { name: 'Бирки тканевые', price: (5 + 15) / 2 },
      { name: 'Этикетки бумажные', price: (2 + 10) / 2 },
      { name: 'Лента с логотипом', price: (20 + 50) / 2 },
      { name: 'Фастекс / пряжка', price: (5 + 25) / 2 },
      { name: 'Нитки швейные 40/2 (бобина)', price: (10 + 25) / 2 },
    ];

    for (const acc of defaultAccessories) {
      await query(
        'INSERT INTO accessories(name, price, user_id) VALUES($1, $2, NULL) ON CONFLICT (name, user_id) DO UPDATE SET price = EXCLUDED.price',
        [acc.name, acc.price]
      );
      logger.info(`Global Accessory "${acc.name}" processed.`);
    }
    logger.info('Global accessories data inserted/updated.');

  } catch (err) {
    logger.error('Error inserting initial data:', err);
    process.exit(1);
  } finally {
    // Внимание: не закрывайте pool здесь, если бот будет использовать его сразу после миграции в том же процессе.
    // Если это отдельный скрипт, который запускается и завершается, то можно pool.end();
  }
}

async function main() {
  try {
    await createTables();
    await insertInitialData();
    logger.info('Database setup and data migration for fabrics completed successfully!');
    process.exit(0);
  } catch (error) {
    logger.error('Database setup and data migration for fabrics failed:', error);
    process.exit(1);
  }
}

main(); 