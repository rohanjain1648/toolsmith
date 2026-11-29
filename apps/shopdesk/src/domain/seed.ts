import { addDays, resolveToday } from './dates';
import { mulberry32 } from './random';
import type { Address, Customer, Order, OrderLine, OrderStatus, StoreData } from './types';

/** ShopDesk's time zone (TOOLSMITH_TIMEZONE). */
export const TIMEZONE = process.env.TOOLSMITH_TIMEZONE || 'Asia/Kolkata';
/**
 * "Today" for every ShopDesk session: the real date in TIMEZONE, read once at
 * start-up so the store and the tasks agree for the whole run. TOOLSMITH_TODAY
 * pins it (tests and reproducible runs).
 */
export const TODAY = resolveToday(process.env.TOOLSMITH_TODAY, TIMEZONE);
export const CURRENCY = 'INR';

const SEED = 20261126;

/** [name, line1, city, postal code, country code] */
const PEOPLE: readonly [string, string, string, string, string][] = [
  ['Priya Sharma', '221 Indiranagar 100 Feet Road', 'Bengaluru', '560038', 'IN'],
  ['Arjun Mehta', '14 Carter Road, Bandra West', 'Mumbai', '400050', 'IN'],
  ['Ananya Iyer', '8 TTK Road, Alwarpet', 'Chennai', '600018', 'IN'],
  ['Rohan Gupta', '52 Hauz Khas Village', 'New Delhi', '110016', 'IN'],
  ['Kavya Nair', '3 Marine Drive', 'Kochi', '682031', 'IN'],
  ['Vikram Singh', '17 MI Road', 'Jaipur', '302001', 'IN'],
  ['Meera Krishnan', '45 Road No. 36, Jubilee Hills', 'Hyderabad', '500033', 'IN'],
  ['Aditya Rao', '9 FC Road, Shivajinagar', 'Pune', '411005', 'IN'],
  ['Sneha Patel', '27 CG Road, Navrangpura', 'Ahmedabad', '380009', 'IN'],
  ['Karan Malhotra', '61 Sector 17', 'Chandigarh', '160017', 'IN'],
  ['Ishita Banerjee', '12 Park Street', 'Kolkata', '700016', 'IN'],
  ['Rahul Verma', '88 Hazratganj', 'Lucknow', '226001', 'IN'],
  ['Pooja Reddy', '5 Road No. 12, Banjara Hills', 'Hyderabad', '500034', 'IN'],
  ['Siddharth Joshi', '33 Lane 6, Koregaon Park', 'Pune', '411001', 'IN'],
  ['Neha Kapoor', '19 Khan Market', 'New Delhi', '110003', 'IN'],
  ['Aman Chauhan', '70 Rajpur Road', 'Dehradun', '248001', 'IN'],
  ['Divya Menon', '6 Kowdiar Road', 'Thiruvananthapuram', '695003', 'IN'],
  ['Harsh Agarwal', '41 Civil Lines', 'Kanpur', '208001', 'IN'],
  ['Riya Desai', '2 Altamount Road', 'Mumbai', '400026', 'IN'],
  ['Nikhil Bhatt', '15 Ring Road', 'Surat', '395002', 'IN'],
  ['Tanvi Kulkarni', '24 Dhantoli', 'Nagpur', '440012', 'IN'],
  ['Varun Saxena', '10 MP Nagar Zone 1', 'Bhopal', '462011', 'IN'],
  ['Aisha Khan', '7 Frazer Town', 'Bengaluru', '560005', 'IN'],
  ['Manish Tiwari', '36 Boring Road', 'Patna', '800001', 'IN'],
  ['Shreya Ghosh', '4 Sector V, Salt Lake', 'Kolkata', '700091', 'IN'],
  ['Kabir Sethi', '58 Model Town', 'Ludhiana', '141002', 'IN'],
  ['Lakshmi Pillai', '11 2nd Avenue, Anna Nagar', 'Chennai', '600040', 'IN'],
  ['Dev Chopra', '29 Golf Course Road', 'Gurugram', '122002', 'IN'],
  ['Emma Wilson', '18 Baker Street', 'London', 'NW1 6XE', 'GB'],
  ['Liam Chen', '230 Orchard Road', 'Singapore', '238854', 'SG'],
  ['Sofia Garcia', 'Calle de Alcalá 45', 'Madrid', '28014', 'ES'],
  ['Noah Okafor', '12 Admiralty Way', 'Lagos', '106104', 'NG'],
  ['Olivia Brown', '350 5th Avenue', 'New York', '10118', 'US'],
  ['Yuki Tanaka', '2-1-1 Nihonbashi', 'Tokyo', '103-0027', 'JP'],
  ['Lucas Martin', '8 Rue de Rivoli', 'Paris', '75004', 'FR'],
  ['Amara Mensah', '21 Oxford Street, Osu', 'Accra', 'GA-157', 'GH'],
  ['Hannah Schmidt', 'Friedrichstraße 43', 'Berlin', '10117', 'DE'],
  ['Omar Haddad', '1 Sheikh Zayed Road', 'Dubai', '00000', 'AE'],
  ['Chloe Dubois', '77 King Street West', 'Toronto', 'M5K 1A2', 'CA'],
  ['Mateo Rossi', 'Via Montenapoleone 8', 'Milan', '20121', 'IT'],
];

/** [sku, name, unit price in paise] */
const PRODUCTS: readonly [string, string, number][] = [
  ['SKU-MUG-01', 'Ceramic coffee mug', 34_900],
  ['SKU-BTL-02', 'Steel water bottle', 59_900],
  ['SKU-KRT-03', 'Cotton kurta', 129_900],
  ['SKU-YGM-04', 'Yoga mat', 89_950],
  ['SKU-LMP-05', 'LED desk lamp', 149_900],
  ['SKU-SPK-06', 'Bluetooth speaker', 249_900],
  ['SKU-NTB-07', 'Notebook set (3)', 24_950],
  ['SKU-TEA-08', 'Assam tea sampler', 44_900],
  ['SKU-SHO-09', 'Running shoes', 399_900],
  ['SKU-BAG-10', 'Laptop backpack', 189_900],
  ['SKU-CLK-11', 'Wall clock', 79_900],
  ['SKU-BED-12', 'Cotton bedsheet set', 169_900],
  ['SKU-CSE-13', 'Phone case', 29_900],
  ['SKU-EAR-14', 'Wireless earbuds', 349_900],
  ['SKU-SPC-15', 'Masala spice box', 64_950],
  ['SKU-PAN-16', 'Cast iron pan', 219_900],
  ['SKU-POT-17', 'Terracotta plant pot', 19_900],
  ['SKU-CDL-18', 'Scented candle', 39_950],
  ['SKU-MSE-19', 'Wireless mouse', 99_900],
  ['SKU-UMB-20', 'Travel umbrella', 54_900],
  ['SKU-SUN-21', 'Polarised sunglasses', 159_900],
  ['SKU-WLT-22', 'Leather wallet', 119_900],
  ['SKU-PZL-23', '1000-piece jigsaw puzzle', 74_950],
  ['SKU-COF-24', 'Coffee beans 500g', 89_900],
];

/** Placement window per status, relative to TODAY: [days before today it opens, number of days]. */
const PLACEMENT_WINDOWS: Record<OrderStatus, [number, number]> = {
  delivered: [117, 104], // 117 to 14 days ago
  shipped: [16, 15], // 16 to 2 days ago
  processing: [6, 7], // the last 6 days, including today
  cancelled: [117, 117], // 117 days ago to yesterday
};

const STATUS_COUNTS: Record<OrderStatus, number> = { delivered: 50, shipped: 25, processing: 25, cancelled: 20 };

function emailFor(name: string, index: number): string {
  const [first, last] = name.toLowerCase().split(' ') as [string, string];
  if (index % 3 === 0) return `${first}.${last}@example.com`;
  if (index % 3 === 1) return `${first}${last[0]}@mail.test`;
  return `${last}.${first[0]}@inbox.test`;
}

/** The ShopDesk store: 40 customers and 120 orders, identical on every call for the same TODAY. */
export function seedData(): StoreData {
  const rng = mulberry32(SEED);
  const pick = (n: number) => Math.floor(rng() * n);

  const customers: Customer[] = PEOPLE.map(([name, , city], index) => ({
    id: `CUS-${1001 + index}`,
    name,
    email: emailFor(name, index),
    city,
  }));
  const addresses = new Map<string, Address>(
    PEOPLE.map(([, line1, city, postalCode, countryCode], index) => [
      `CUS-${1001 + index}`,
      { line1, city, postalCode, countryCode },
    ]),
  );

  const statuses = (Object.entries(STATUS_COUNTS) as [OrderStatus, number][]).flatMap(([status, count]) =>
    Array.from({ length: count }, () => status),
  );
  for (let i = statuses.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [statuses[i], statuses[j]] = [statuses[j]!, statuses[i]!];
  }

  const drafts = statuses.map((status, index) => {
    const customer = customers[index < customers.length ? index : pick(customers.length)]!;
    const [daysAgo, span] = PLACEMENT_WINDOWS[status];
    const placedAt = addDays(TODAY, -daysAgo + pick(span));

    const productIndexes = new Set<number>();
    const lineCount = 1 + pick(4);
    while (productIndexes.size < lineCount) productIndexes.add(pick(PRODUCTS.length));
    const lines: OrderLine[] = [...productIndexes].map((productIndex, lineIndex) => {
      const [sku, name, unitPrice] = PRODUCTS[productIndex]!;
      const qty = rng() < 0.7 ? 1 : 2 + pick(2);
      return { id: `LI-${lineIndex + 1}`, sku, name, qty, unitPrice };
    });
    return { index, status, customerId: customer.id, placedAt, lines };
  });

  drafts.sort((a, b) => (a.placedAt === b.placedAt ? a.index - b.index : a.placedAt < b.placedAt ? -1 : 1));
  const orders: Order[] = drafts.map((draft, position) => ({
    id: `ORD-${10001 + position}`,
    customerId: draft.customerId,
    placedAt: draft.placedAt,
    status: draft.status,
    lines: draft.lines,
    shipping: { ...addresses.get(draft.customerId)! },
    refunds: [],
  }));

  return { customers, orders };
}
