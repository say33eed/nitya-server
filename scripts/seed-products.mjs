import process from 'node:process';
import console from 'node:console';
import { MongoClient } from 'mongodb';
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
const client = new MongoClient(process.env.MONGODB_URI);
const products = [
  {
    _id: 'fresh-vegetables',
    name: 'Fresh vegetable basket',
    description: 'A selection of vegetables for everyday cooking.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Vegetables',
    unit: '1 basket',
    price: 350,
    discount: 10,
    stock: 24,
    image: '/images/hero/fresh-produce.webp',
  },
  {
    _id: 'pantry-rice',
    name: 'Rice',
    description: 'Rice for everyday meals.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Grains',
    unit: '1 kg',
    price: 120,
    discount: 5,
    stock: 50,
    image: '/images/hero/pantry-essentials.webp',
  },
  {
    _id: 'red-lentils',
    name: 'Red lentils',
    description: 'Red lentils for dal, soups and other meals.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Pulses',
    unit: '500 g',
    price: 95,
    discount: 0,
    stock: 40,
    image: '/images/hero/pantry-essentials.webp',
  },
  {
    _id: 'mustard-oil',
    name: 'Mustard oil',
    description: 'Mustard oil for everyday cooking.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Cooking essentials',
    unit: '1 L',
    price: 320,
    discount: 10,
    stock: 20,
    image: '/images/hero/pantry-essentials.webp',
  },
  {
    _id: 'farm-eggs',
    name: 'Farm eggs',
    description: 'A pack of six eggs for cooking and baking.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Eggs',
    unit: '6 pcs',
    price: 75,
    discount: 0,
    stock: 30,
    image: '/images/hero/pantry-essentials.webp',
  },
  {
    _id: 'grocery-tote',
    name: 'Everyday grocery bundle',
    description: 'A bundle of everyday grocery essentials.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Essentials',
    unit: '1 bundle',
    price: 650,
    discount: 5,
    stock: 12,
    image: '/images/hero/everyday-shopping.webp',
  },
  {
    _id: 'fresh-fruit',
    name: 'Fresh fruit selection',
    description: 'A selection of fruits for everyday snacks.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Fruits',
    unit: '1 basket',
    price: 280,
    discount: 0,
    stock: 18,
    image: '/images/hero/everyday-shopping.webp',
  },
  {
    _id: 'fresh-bread',
    name: 'Fresh bread',
    description: 'A loaf of bread for everyday meals.',
    storeId: 'demo-market',
    storeName: 'Nitya Demo Market',
    category: 'Bakery',
    unit: '1 loaf',
    price: 90,
    discount: 0,
    stock: 0,
    image: '/images/hero/everyday-shopping.webp',
  },
];
try {
  const collection = client.db(process.env.MONGODB_DB || 'nitya').collection('products');
  await collection.bulkWrite(
    products.map(({ _id, ...fields }) => ({
      updateOne: { filter: { _id }, update: { $setOnInsert: fields }, upsert: true },
    })),
  );
  await collection.bulkWrite(
    products.map(({ _id, description }) => ({
      updateOne: {
        filter: { _id, description: { $exists: false } },
        update: { $set: { description } },
      },
    })),
  );
  console.log('Demo products ready. Existing products preserved.');
} finally {
  await client.close();
}
