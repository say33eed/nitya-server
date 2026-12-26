import test from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryKey,
  canManageCategory,
  canUseCategory,
  protectedCategory,
  publicCategories,
  type Category,
} from '../src/categories.ts';

const storeCategory: Category = {
  name: 'Fruit',
  ownerStoreId: 'store-a',
  image: 'https://example.com/fruit.webp',
  cover: 'https://example.com/fruit.webp',
  icon: 'apple',
  count: 2,
  stored: true,
};

test('category ownership prevents cross-store changes and assignment', () => {
  assert.equal(canManageCategory(storeCategory, 'store-a'), true);
  assert.equal(canManageCategory(storeCategory, 'store-b'), false);
  assert.equal(canUseCategory(storeCategory, 'store-b'), false);
  assert.equal(canManageCategory(storeCategory, null), true);
  const shared = { ...storeCategory, ownerStoreId: null };
  assert.equal(canUseCategory(shared, 'store-b'), true);
  assert.equal(canManageCategory(shared, 'store-b'), false);
});

test('category names normalize and Miscellaneous is protected', () => {
  assert.equal(categoryKey(' Fruit '), categoryKey('FRUIT'));
  assert.equal(protectedCategory(' miscellaneous '), true);
  assert.equal(protectedCategory('Ｍiscellaneous'), true);
  assert.equal(protectedCategory('Fruit'), false);
});

test('public categories contain appearance and count but not ownership', () => {
  const rows = publicCategories([
    storeCategory,
    { ...storeCategory, name: 'New category', count: 0 },
    { ...storeCategory, name: 'Miscellaneous', count: 0, stored: false },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    name: 'Fruit',
    image: storeCategory.image,
    icon: 'apple',
    count: 2,
  });
});
