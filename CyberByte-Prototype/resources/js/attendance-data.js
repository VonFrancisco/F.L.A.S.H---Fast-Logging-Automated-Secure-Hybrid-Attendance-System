(function () {
  const students = [
    "Jane",
    "Alice",
    "Mark",
    "David",
    "Maria",
    "Noah",
    "Sofia",
    "Liam",
    "Ava",
  ].flatMap((firstName) =>
    ["Doe", "Johnson", "Spencer", "Kim", "Santos"].map(
      (lastName) => `${firstName} ${lastName}`,
    ),
  );
  const dates = [
    "Oct 27, 2026",
    "Oct 30, 2026",
    "Nov 3, 2026",
    "Nov 6, 2026",
    "Nov 10, 2026",
    "Nov 13, 2026",
    "Nov 17, 2026",
    "Nov 20, 2026",
    "Nov 24, 2026",
    "Nov 27, 2026",
    "Dec 1, 2026",
    "Dec 4, 2026",
    "Dec 8, 2026",
    "Dec 11, 2026",
    "Dec 15, 2026",
    "Dec 18, 2026",
    "Dec 22, 2026",
    "Dec 25, 2026",
  ];
  const rows = [
    {
      date: "Sept 28, 2026",
      course: "CS101 - Data Structures",
      enrolled: 45,
      present: 39,
      late: 3,
      absent: 3,
    },
    {
      date: "Sept 25, 2026",
      course: "CS101 - Data Structures",
      enrolled: 45,
      present: 39,
      late: 2,
      absent: 4,
    },
    {
      date: "Sept 24, 2026",
      course: "CS102 - Algorithms",
      enrolled: 38,
      present: 35,
      late: 1,
      absent: 2,
    },
    ...dates.flatMap((date, index) => [
      {
        date,
        course: "CS101 - Data Structures",
        enrolled: 45,
        present: 39,
        late: index % 2 === 0 ? 3 : 2,
        absent: index % 2 === 0 ? 3 : 4,
      },
      {
        date,
        course: "CS102 - Algorithms",
        enrolled: 38,
        present: 35,
        late: 1,
        absent: 2,
      },
    ]),
  ];
  const terms = [
    {
      value: "term1",
      label: "Term 1",
      start: new Date(2026, 6, 1),
      end: new Date(2026, 9, 15),
    },
    {
      value: "term2",
      label: "Term 2",
      start: new Date(2026, 9, 15),
    },
    {
      value: "term3",
      label: "Term 3 (Not yet available)",
      disabled: true,
    },
  ];

  window.FLASH_ATTENDANCE_DATA = Object.freeze({
    students: Object.freeze(students),
    rows: Object.freeze(rows.map((row) => Object.freeze(row))),
    terms: Object.freeze(terms.map((term) => Object.freeze(term))),
  });
})();