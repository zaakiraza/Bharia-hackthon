// Three hand-built maps (20 x 14 tiles, 16 px). Buildings are [x, y, w, h]; doors sit on a building edge
// next to a street tile; drones patrol between tile waypoints.
(function () {
  window.LMLevels = [
    {
      name: 'FIRST SHIFT',
      brief: 'One parcel. One slow drone. Learn the route.',
      tips: ['Pick up at the DEPOT with SPACE', 'Deliver to the glowing CYAN door', 'Stay out of the drone light'],
      time: 90,
      deliveries: 1,
      depot: [1, 1],
      start: [2, 1],
      buildings: [[3, 3, 4, 3], [10, 3, 5, 3], [3, 8, 4, 3], [10, 8, 5, 3]],
      doors: [[5, 5], [12, 3], [6, 9], [10, 10]],
      firstTarget: 1,
      drones: [{ path: [[8, 2], [8, 11]], speed: 26 }],
    },
    {
      name: 'MARKET DISTRICT',
      brief: 'Three drops through the stalls. Two drones on patrol.',
      tips: ['Stalls narrow the lanes', 'Sprint with SHIFT to cross open ground', 'A streak multiplies your pay'],
      time: 100,
      deliveries: 3,
      depot: [1, 1],
      start: [1, 2],
      buildings: [
        [3, 2, 3, 2], [8, 2, 4, 2], [14, 2, 4, 2],
        [3, 6, 2, 2], [7, 6, 2, 2], [11, 6, 2, 2], [15, 6, 2, 2],
        [3, 10, 5, 2], [10, 10, 3, 2], [15, 10, 3, 2],
      ],
      doors: [[4, 3], [9, 2], [16, 3], [5, 10], [11, 11], [17, 10]],
      drones: [
        { path: [[2, 5], [17, 5]], speed: 32 },
        { path: [[13, 4], [13, 9], [14, 12], [14, 9]], speed: 28 },
      ],
    },
    {
      name: 'NIGHT EXPRESS',
      brief: 'Four drops. Four drones. The city never sleeps.',
      tips: ['Drones chase when the meter fills', 'Break line of sight to lose them', 'Close calls pay a bonus'],
      time: 115,
      deliveries: 4,
      depot: [1, 12],
      start: [2, 12],
      buildings: [
        [3, 2, 2, 4], [7, 2, 4, 2], [13, 2, 2, 4], [16, 2, 2, 2],
        [7, 5, 2, 3], [10, 6, 4, 2], [3, 8, 3, 2], [16, 6, 2, 4],
        [7, 10, 3, 2], [12, 10, 2, 2], [15, 11, 3, 1],
      ],
      doors: [[4, 5], [9, 3], [14, 5], [17, 3], [12, 7], [4, 9], [16, 8], [8, 11], [13, 10]],
      drones: [
        { path: [[1, 1], [18, 1]], speed: 40 },
        { path: [[6, 4], [6, 12], [11, 12], [11, 4]], speed: 34 },
        { path: [[15, 5], [15, 10]], speed: 36 },
        { path: [[1, 7], [6, 7]], speed: 42 },
      ],
    },
  ];
})();
