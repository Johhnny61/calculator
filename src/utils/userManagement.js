const fs = require('fs');
const path = require('path');

const usersPath = path.join(__dirname, '../data/users.json');

const loadUsers = () => {
  try {
    const data = fs.readFileSync(usersPath);
    return JSON.parse(data);
  } catch (e) {
    // Если файл не существует или пуст, возвращаем пустой массив
    if (e.code === 'ENOENT' || e.name === 'SyntaxError') {
      return [];
    }
    console.error('Error loading users:', e);
    return [];
  }
};

const saveUsers = (users) => {
  fs.writeFileSync(usersPath, JSON.stringify(users, null, 2));
};

const findUser = (userId) => {
  const users = loadUsers();
  return users.find(u => u.id === userId);
};

module.exports = {
  loadUsers,
  saveUsers,
  findUser
}; 