import type { Allocation, CoverageRule, Employee, Model, Named, Pod } from './model'

export const demoMonth = '2026-12'

type ProcessId = 'support' | 'cart' | 'retention' | 'ndr'

const processes: Named[] = [
  { id: 'support', name: 'Customer Support' },
  { id: 'cart', name: 'Abandoned Cart Conversions' },
  { id: 'retention', name: 'Retention' },
  { id: 'ndr', name: 'NDR' },
]

const pods: Pod[] = [
  { id: 'consumer-care', name: 'Consumer Care', leadId: 'employee-meera-iyer' },
  { id: 'lifestyle', name: 'Lifestyle', leadId: 'employee-samiksha-rao' },
  { id: 'growth', name: 'Growth', leadId: 'employee-aditi-bhat' },
  { id: 'home-goods', name: 'Home & Goods', leadId: 'employee-zoya-sheikh' },
  { id: 'delivery', name: 'Delivery Operations', leadId: 'employee-dhruv-kulkarni' },
]

const dedicatedAccounts = [
  { brand: 'Fable & Fern', employee: 'Meera Iyer', podId: 'consumer-care', secondary: 'cart' },
  { brand: 'Paper Harbor', employee: 'Arjun Sethi', podId: 'consumer-care', secondary: 'retention' },
  { brand: 'Mossline', employee: 'Naina Bose', podId: 'consumer-care', secondary: 'ndr' },
  { brand: 'Copper Kite', employee: 'Vihaan Patel', podId: 'consumer-care', secondary: 'cart' },
  { brand: 'Satin Orchard', employee: 'Samiksha Rao', podId: 'lifestyle', secondary: 'retention' },
  { brand: 'Juniper Lane', employee: 'Adil Merchant', podId: 'lifestyle', secondary: 'ndr' },
  { brand: 'Clove Coast', employee: 'Sara Thomas', podId: 'lifestyle', secondary: 'cart' },
  { brand: 'Parch & Pine', employee: 'Hriday Jain', podId: 'lifestyle', secondary: 'retention' },
  { brand: 'Alder & Loom', employee: 'Aditi Bhat', podId: 'growth', secondary: 'ndr' },
  { brand: 'Moonwell', employee: 'Rithvik Shah', podId: 'growth', secondary: 'cart' },
  { brand: 'Hearth Parcel', employee: 'Diya Narang', podId: 'growth', secondary: 'retention' },
  { brand: 'Wildgrain', employee: 'Omar Ali', podId: 'growth', secondary: 'ndr' },
  { brand: 'Cloudberry', employee: 'Zoya Sheikh', podId: 'home-goods', secondary: 'cart' },
  { brand: 'Studio Marigold', employee: 'Varun Ghosh', podId: 'home-goods', secondary: 'retention' },
  { brand: 'Morrow Table', employee: 'Manasi Desai', podId: 'home-goods', secondary: 'ndr' },
  { brand: 'Sandbar Supply', employee: 'Kunal Mehta', podId: 'home-goods', secondary: 'cart' },
  { brand: 'Banyan Thread', employee: 'Dhruv Kulkarni', podId: 'delivery', secondary: 'retention' },
  { brand: 'Kindred Shelf', employee: 'Ira Fernandes', podId: 'delivery', secondary: 'ndr' },
  { brand: 'Meadow Circuit', employee: 'Tanvi Gupta', podId: 'delivery', secondary: 'cart' },
  { brand: 'Red Fern Goods', employee: 'Neel Vora', podId: 'delivery', secondary: 'retention' },
] satisfies { brand: string; employee: string; podId: string; secondary: ProcessId }[]

const shortCalendar = 'except-sundays-holidays'
const holidayCalendar = 'except-holidays'

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const employeeId = (name: string) => `employee-${slug(name)}`

function person(name: string, podId: string, options: Partial<Omit<Employee, 'id' | 'name' | 'podId'>> = {}): Employee {
  return {
    id: employeeId(name),
    name,
    podId,
    role: pods.some((pod) => pod.leadId === employeeId(name)) ? 'Pod lead' : 'Account specialist',
    capacity: 2,
    hardOff: [0],
    preferredOff: [],
    worksHolidays: false,
    maxWeekDays: 6,
    ...options,
  }
}

export const demoScenarios = [
  {
    label: 'Single-primary leave',
    description: 'Approve Meera Iyer’s leave on December 8. Fable & Fern loses Customer Support and Abandoned Cart Conversions. Avni Thakur is eligible to cover both.',
    date: '2026-12-08',
    employeeId: employeeId('Meera Iyer'),
  },
  {
    label: 'Shared-team leave',
    description: 'Approve Priya Menon’s leave on December 10. At Forma & Field, Shreya Kapoor can cover Retention. Customer Support still needs a second eligible employee alongside Rohan Das.',
    date: '2026-12-10',
    employeeId: employeeId('Priya Menon'),
  },
  {
    label: 'Sunday backup unavailable',
    description: 'Approve Avni Thakur’s leave on December 13. Meera Iyer has a mandatory Sunday off, so both Fable & Fern services have zero eligible people available.',
    date: '2026-12-13',
    employeeId: employeeId('Avni Thakur'),
  },
]

export function createDemoModel(): Model {
  const employees = dedicatedAccounts.map((account) => person(account.employee, account.podId, {
    worksHolidays: account.employee === 'Meera Iyer',
    preferredOff: ['Vihaan Patel', 'Sara Thomas', 'Ira Fernandes'].includes(account.employee) ? [6] : [],
  }))
  employees.push(
    person('Priya Menon', 'consumer-care', { role: 'Support and retention specialist', preferredOff: [6] }),
    person('Rohan Das', 'consumer-care', { role: 'Support and conversion specialist', preferredOff: [5] }),
    person('Shreya Kapoor', 'consumer-care', { role: 'Retention and delivery specialist' }),
    person('Ishaan Gill', 'lifestyle', { role: 'Cross-trained support specialist', capacity: 3 }),
    person('Anika Sen', 'lifestyle', { role: 'Support and retention specialist' }),
    person('Kabir Nair', 'lifestyle', { role: 'Delivery specialist' }),
    person('Avni Thakur', 'growth', {
      role: 'Cross-pod support specialist', capacity: 3, hardOff: [6], preferredOff: [0], worksHolidays: true,
    }),
    person('Kiran Mathew', 'growth', { role: 'Delivery and weekend specialist', capacity: 3, hardOff: [1] }),
    person('Nisha Roy', 'home-goods', { role: 'Support and weekend specialist', hardOff: [6] }),
    person('Rhea Sinha', 'home-goods', { role: 'Retention specialist' }),
    person('Rehan Bedi', 'delivery', { role: 'Dedicated support specialist' }),
    person('Jaspreet Kaur', 'delivery', { role: 'Delivery specialist' }),
  )

  const brands: Named[] = []
  const rules: CoverageRule[] = []
  const allocations: Allocation[] = []

  function addBrand(name: string) {
    const id = slug(name)
    brands.push({ id, name })
    return id
  }

  function addRule(
    brandId: string,
    processId: ProcessId,
    primary: string[],
    backup: string[] = [],
    options: Partial<Omit<CoverageRule, 'id' | 'brandId' | 'processId'>> = {},
  ) {
    const id = `${brandId}-${processId}`
    rules.push({
      id, brandId, processId, calendar: shortCalendar, minimum: 1,
      weekdayMinimum: {}, dateMinimum: {}, cost: 1, exclusive: false, ...options,
    })
    for (const [kind, names] of [['primary', primary], ['backup', backup]] as const) {
      for (const name of names) {
        const employee = employeeId(name)
        allocations.push({ id: `${id}-${employee}`, employeeId: employee, ruleId: id, kind })
      }
    }
  }

  for (const account of dedicatedAccounts) {
    const brand = addBrand(account.brand)
    const primary = [account.employee]
    if (brand === 'fable-fern') {
      addRule(brand, 'support', primary, ['Avni Thakur'], { calendar: 'daily' })
      addRule(brand, account.secondary, primary, ['Avni Thakur'], { calendar: holidayCalendar })
    } else if (brand === 'clove-coast' || brand === 'studio-marigold') {
      const backup = brand === 'clove-coast' ? 'Kiran Mathew' : 'Nisha Roy'
      addRule(brand, 'support', primary, [backup], { calendar: holidayCalendar })
      addRule(brand, account.secondary, primary)
    } else {
      addRule(brand, 'support', primary)
      addRule(brand, account.secondary, primary)
    }
  }

  const forma = addBrand('Forma & Field')
  addRule(forma, 'support', ['Priya Menon', 'Rohan Das'], [], { weekdayMinimum: { 4: 2 } })
  addRule(forma, 'cart', ['Rohan Das'])
  addRule(forma, 'retention', ['Priya Menon', 'Shreya Kapoor'])
  addRule(forma, 'ndr', ['Shreya Kapoor'])

  const luma = addBrand('Luma Pantry')
  addRule(luma, 'support', ['Ishaan Gill', 'Anika Sen'], [], { dateMinimum: { '2026-12-14': 2 } })
  addRule(luma, 'retention', ['Anika Sen'])
  addRule(luma, 'ndr', ['Kabir Nair'], ['Ishaan Gill'], { cost: 2 })

  const tideframe = addBrand('Tideframe')
  addRule(tideframe, 'support', ['Avni Thakur'], ['Kiran Mathew'])
  addRule(tideframe, 'ndr', ['Kiran Mathew'], ['Avni Thakur'])

  const cedar = addBrand('Cedar Atlas')
  addRule(cedar, 'support', ['Nisha Roy'], ['Rhea Sinha'])
  addRule(cedar, 'retention', ['Rhea Sinha'])

  const vale = addBrand('Vale & Finch')
  addRule(vale, 'support', ['Rehan Bedi'], [], { exclusive: true })
  addRule(vale, 'ndr', ['Jaspreet Kaur'])

  return {
    employees, pods: structuredClone(pods), brands, processes: structuredClone(processes), rules, allocations,
    holidays: [
      { id: 'team-service-holiday', date: '2026-12-18', name: 'Year-end service holiday' },
      { id: 'christmas', date: '2026-12-25', name: 'Christmas Day' },
    ],
    events: [
      { id: 'leave-meera', employeeId: employeeId('Meera Iyer'), date: '2026-12-22', kind: 'leave', note: 'Approved planned leave' },
      { id: 'comp-kabir', employeeId: employeeId('Kabir Nair'), date: '2026-12-16', kind: 'comp-off', note: 'Comp-off for previous promo support' },
      { id: 'unavailable-kiran', employeeId: employeeId('Kiran Mathew'), date: '2026-12-17', kind: 'unavailable', note: 'Approved unavailability' },
    ],
  }
}
