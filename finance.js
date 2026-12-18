/* Four Walls. All calculations are local. Amounts are in the selected currency.
   Sum money as integer cents and keep fractional days until display. */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const types = ['Extra', 'Budgeted', 'Transfer', 'Credit'];
  const categories = ['Other', 'Dining', 'Shopping', 'Transport', 'Fun', 'Groceries', 'Bills'];
  const cents = n => Math.round(n * 100);
  const validAmount = n => Number.isFinite(n) && n >= 0 && n <= 1e12;
  const iso = d => new Date(d).toISOString().slice(0, 10);

  function today() {
    const now = new Date();
    return iso(now.getTime() - now.getTimezoneOffset() * 60000);
  }

  function validDate(value, end = today()) {
    return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
      value >= '1900-01-01' && value <= end &&
      Number.isFinite(Date.parse(value)) && iso(value) === value;
  }

  function monthly(p) {
    const fixed = p.bills.reduce((sum, bill) => sum + cents(bill.amount), 0);
    return (cents(p.income) - fixed - cents(p.budget)) / 100;
  }

  function impact(row, start) {
    if (row.date < start) return 0;
    if (row.type === 'Extra') return row.amount;
    if (row.type === 'Credit') return -row.amount;
    return 0;
  }

  function estimate(state, asOf = today()) {
    const { plan: p, rows } = state;
    const rate = monthly(p);
    const daily = rate * 12 / 365.25;
    const days = (Date.parse(asOf) - Date.parse(p.start)) / DAY;
    const net = rows.reduce((sum, row) => sum + cents(impact(row, p.start)), 0) / 100;
    const baseline = p.saved + daily * days;
    const balance = baseline - net;
    function forecast(extra = net) {
      const gap = p.target - baseline + extra;
      if (gap < 1e-8) return 'Funded';
      if (daily <= 0) return 'No surplus';
      const time = Date.parse(asOf) + Math.ceil(gap / daily - 1e-10) * DAY;
      return time > Date.parse('9999-12-31') ? 'Beyond range' : iso(time);
    }
    return { rate, daily, net, balance, forecast };
  }

  function duration(value, daily) {
    if (!value) return '0 days';
    if (!(daily > 0)) return 'Unavailable';
    const days = Math.abs(value) / daily;
    const units = days >= 1 ? 'day' : days >= 1 / 24 ? 'hr' : 'min';
    const n = Number((days * (units === 'day' ? 1 : units === 'hr' ? 24 : 1440)).toFixed(1));
    return (n ? n.toLocaleString('en-US') : '<0.1') + ' ' + units + (n === 1 || units === 'min' ? '' : 's');
  }

  // Normalize backups, including single-file tracker backups. Ignore unknown fields.
  function validate(data) {
    const { plan: p, rows } = data;
    const end = today();
    const check = condition => {
      if (!condition) throw new Error('Invalid plan or transaction data.');
    };
    check(validDate(p.start, end) && /^[A-Z]{3}$/.test(p.currency));
    check([p.target, p.saved, p.income, p.budget].every(validAmount) && p.target >= 0.01);
    const bills = p.bills ?? [{ name: 'Fixed bills', amount: p.fixed }];
    check(Array.isArray(bills) && Array.isArray(rows));
    const plan = {
      target: p.target, saved: p.saved, start: p.start, income: p.income, budget: p.budget,
      currency: p.currency,
      bills: bills.map(({ name, amount }) => {
        check(typeof name === 'string' && validAmount(amount));
        return { name, amount };
      })
    };
    const clean = rows.map(({ desc, date, type, amount, category }) => {
      check(typeof desc === 'string' && desc.trim() && validDate(date, end));
      check(types.includes(type) && validAmount(amount) && amount >= 0.01);
      return { desc, date, type, amount, category: categories.includes(category) ? category : 'Other' };
    });
    return { plan, rows: clean };
  }

  // Handle quoted delimiters, embedded line breaks and doubled quotes.
  function split(text, separator) {
    const rows = [];
    let field = '', row = [], quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const char = text[i] ?? '\n';
      if (char === '"' && (quoted || !field.trim())) {
        if (quoted && text[i+1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (char === separator || char === '\n' || char === '\r')) {
        row.push(field.trim());
        field = '';
        if (char !== separator) {
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else field += char;
    }
    return quoted ? [] : rows;
  }

  function parse(text) {
    let best = [], bestScore = 0;
    for (const delimiter of [',', '\t', ';']) {
      const rows = split(text.replace(/^\uFEFF/, ''), delimiter);
      const widths = {};
      for (const row of rows.slice(0, 100)) {
        if (row.length >= 3) widths[row.length] = (widths[row.length] || 0) + 1;
      }
      const score = Math.max(0, ...Object.entries(widths).map(([n, count]) => count * 100 + Math.min(99, +n)));
      if (score > bestScore) { best = rows; bestScore = score; }
    }
    if (!best.length) throw new Error('Use at least three columns separated by commas, tabs or semicolons. Check quotation marks.');
    return best;
  }

  function dateOf(raw, order) {
    const match = raw?.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})(?:[ T].*)?$/);
    if (!match) return '';
    let [, year, month, day] = match;
    if (year.length !== 4) {
      [year, month, day] = order === 'dmy' ? [day, month, year] : [day, year, month];
    }
    if (year.length === 2) year = '20' + year;
    return [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  }

  function amountOf(raw) {
    if (!raw || raw === '-') return 0;
    const number = raw.replace(/[$£€₹\s]/g, '').replace(/^\((.*)\)$/, '-$1');
    if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?|\.\d{1,2})$/.test(number)) return NaN;
    return Number(number.replaceAll(',', ''));
  }

  function guess(rows) {
    let header = rows.findIndex(row => row.length >= 3 && row.some(cell => /\bdate\b/i.test(cell)));
    const first = header < 0 ? rows.findIndex(row => row.length >= 3) : header + 1;
    const sample = rows[first] || [];
    const names = rows[header] || [];
    const find = regex => names.findIndex(name => regex.test(name));
    let date = find(/date/i), desc = find(/description|merchant|payee|memo|details|narrative/i);
    let amt = find(/debit|withdrawal|money out|^charges?$/i);
    let credit = find(/credit|deposit|money in/i);
    if (amt === -1 || amt === credit) {
      amt = find(/amount|value/i);
      credit = -1;
    }
    if (!names.length) {
      date = sample.findIndex(value => dateOf(value, 'mdy'));
      desc = sample.findIndex((value, index) => index !== date && value && isNaN(amountOf(value)));
      if (date === 0 && desc === 1) {
        amt = 2;
        // Common headerless bank export: date, merchant, debit, credit, balance.
        if (sample.length >= 4 && rows.slice(first, first+10).every(row =>
          (!row[2] || !row[3]) && (!isNaN(amountOf(row[3]))))) credit = 3;
      }
    }
    const dmy = rows.slice(first, first + 50).some(row => /^(?:1[3-9]|[23]\d)[./-]/.test(row[date]));
    return { first: first + 1, date, desc, amt, credit, order: dmy ? 'dmy' : 'mdy' };
  }

  const signature = row => JSON.stringify([row.date, row.desc.toLowerCase().trim().replace(/\s+/g, ' '), cents(row.amount)]);

  function review(rows, options, state) {
    const { first, date, desc, amt, credit, sign, order, type } = options;
    if (!Number.isInteger(first) || first < 1 || first > rows.length) throw new Error('Choose a first data row in your file.');
    if (Math.min(date, desc, amt) < 0 || new Set([date,desc,amt,credit]).size !== 4)
      throw new Error('Choose distinct columns for date, description and amount. Map credit only for a separate credit column.');
    const seen = new Set(state.rows.map(signature));
    const entries = [], skipped = [];
    const end = today();
    for (let i = first - 1; i < rows.length; i++) {
      const cells = rows[i], day = dateOf(cells[date], order);
      const x = amountOf(cells[amt]), y = amountOf(cells[credit]);
      const signed = credit < 0 ? x * sign : Math.abs(x) - Math.abs(y);
      let reason = '';
      if (!validDate(day, end)) reason = 'Invalid or future date';
      else if (!cells[desc]) reason = 'Missing description';
      else if (credit >= 0 && x && y) reason = 'Both debit and credit filled';
      else if (!validAmount(Math.abs(signed)) || !signed) reason = 'Invalid or zero amount';
      if (reason) { skipped.push('Row ' + (i + 1) + ' · ' + reason); continue; }
      const row = { date: day, desc: cells[desc], amount: Math.abs(signed), type: signed > 0 ? type : 'Transfer', category: 'Other' };
      const key = signature(row), duplicate = seen.has(key);
      seen.add(key);
      entries.push({ row, duplicate, selected: !duplicate, incoming: signed < 0, early: day < state.plan.start });
    }
    return { entries, skipped };
  }

  root.FourWalls = { types, categories, today, monthly, validDate, impact, estimate, duration, validate, parse, guess, review };
})(globalThis);
