// Working days (Mon-Fri without the Romanian public holidays). Dates are "YYYY-MM-DD".
const { addDays } = require("./time");

const FIXED = ["01-01", "01-02", "01-06", "01-07", "01-24", "05-01", "06-01", "08-15", "11-30", "12-01", "12-25", "12-26"];

// Orthodox Easter Sunday (Meeus, Julian calendar + 13 days: valid 1900-2099).
function easter(year) {
  const d = (19 * (year % 19) + 15) % 30;
  const e = (2 * (year % 4) + 4 * (year % 7) - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  return addDays(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, 13);
}

function isWorkday(date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6 || FIXED.includes(date.slice(5))) return false;
  const e = easter(Number(date.slice(0, 4)));
  return ![-2, 1, 50].some((n) => addDays(e, n) === date); // Good Friday, Easter Monday, Whit Monday
}

// The n-th working day after `date` (the day itself does not count).
function addWorkdays(date, n) {
  let d = date;
  for (let left = n; left > 0;) { d = addDays(d, 1); if (isWorkday(d)) left--; }
  return d;
}

module.exports = { easter, isWorkday, addWorkdays };
