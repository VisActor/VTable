import { execFileSync } from 'child_process';
import { resolve } from 'path';

const generateWeeks = `
  const { generateTimeLineDate } = require('./src/gantt-helper');
  const [start, end, startOfWeek, step] = JSON.parse(process.argv[1]);
  const startDate = new Date(start);
  const endDate = new Date(end);
  const firstTime = startDate.getTime();
  const columns = generateTimeLineDate(startDate, endDate, { unit: 'week', step, startOfWeek });
  const localDate = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()];

  process.stdout.write(JSON.stringify({
    starts: columns.map(({ startDate }) => localDate(startDate)),
    startsAtRequestedTime: columns[0].startDate.getTime() === firstTime,
    contiguous: columns.every(({ startDate }, i) =>
      i === 0 || columns[i - 1].endDate.getTime() + 1 === startDate.getTime()
    ),
    endsAtRequestedTime: columns[columns.length - 1].endDate.getTime() === endDate.getTime()
  }));
`;

describe('Gantt week scale', () => {
  const cases = [
    {
      timezone: 'America/Los_Angeles',
      start: '2026-10-25T00:00:00',
      end: '2026-11-10T12:00:00',
      startOfWeek: 'sunday',
      step: 1,
      starts: [
        [2026, 10, 25],
        [2026, 11, 1],
        [2026, 11, 8]
      ]
    },
    {
      timezone: 'America/Santiago',
      start: '2027-03-28T00:00:00',
      end: '2027-04-13T12:00:00',
      startOfWeek: 'sunday',
      step: 1,
      starts: [
        [2027, 3, 28],
        [2027, 4, 4],
        [2027, 4, 11]
      ]
    },
    {
      timezone: 'UTC',
      start: '2026-10-29T12:00:00',
      end: '2026-11-26T18:30:00',
      startOfWeek: 'monday',
      step: 2,
      starts: [
        [2026, 10, 29],
        [2026, 11, 9],
        [2026, 11, 23]
      ]
    },
    {
      timezone: 'UTC',
      start: '0099-10-25T00:00:00',
      end: '0099-11-10T12:00:00',
      startOfWeek: 'sunday',
      step: 1,
      starts: [
        [99, 10, 25],
        [99, 11, 1],
        [99, 11, 8]
      ]
    }
  ];

  for (const { timezone, start, end, startOfWeek, step, starts } of cases) {
    test(`generates contiguous calendar weeks from ${start} in ${timezone}`, () => {
      // Set the time zone at process startup and bound the call if a week stops advancing.
      const output = execFileSync(
        'node',
        ['-r', 'ts-node/register/transpile-only', '-e', generateWeeks, JSON.stringify([start, end, startOfWeek, step])],
        {
          cwd: resolve(__dirname, '..'),
          encoding: 'utf8',
          env: { ...process.env, TZ: timezone },
          timeout: 8000
        }
      );

      expect(JSON.parse(output)).toEqual({
        starts,
        startsAtRequestedTime: true,
        contiguous: true,
        endsAtRequestedTime: true
      });
    });
  }
});
