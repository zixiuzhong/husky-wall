const bostonDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function reportingDay(timestamp) {
  const parts = Object.fromEntries(bostonDate.formatToParts(timestamp).map(({type, value}) => [type, value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000;
}

export function dailyActivitySeries({today, span, coverage, history, signups}) {
  const first = Math.max(today - span + 1, reportingDay(coverage));
  const activityByDay = new Map(history.map(record => [record.day, record]));
  const signupsByDay = new Map(signups.map(record => [record.day, record.signups]));
  const days = [];
  for (let day = first; day <= today; day++) {
    const activity = activityByDay.get(day);
    days.push({
      day,
      newMembers: signupsByDay.get(day) ?? 0,
      active: activity?.active ?? 0,
      posts: activity?.posts ?? 0,
      ink: activity?.ink ?? 0,
    });
  }
  return days;
}
