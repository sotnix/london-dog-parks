// Read by a tester from the fence and gates text, without looking at the parser or its output.
// [id, lowest fence in cm, widest gap in cm (bars, under the fence or under a gate), gap under a gate (left out where the text is not clear)]
export const SAFETY = [
  ['P009', 86, null, null], ['P010', null, 10, 10], ['P012', 90, null, null], ['P019', 120, 12, 12], ['P020', 102, 12, 12], ['P021', 130, 10, null],
  ['P026', 97, 10, null], ['P027', 120, 10.5, null], ['P028', 90, 14, null], ['P029', 100, null], ['P030', 121, 11, null], ['P031', 90, null, null], ['P032', 100, 8, null],
  ['P035', 145, null, null], ['P036', 110, 7, null], ['P045', 110, null], ['P046', null, null, null], ['P047', 110, 10, null], ['P048', 180, 13], ['P052', 110, 12, null], ['P053', 118, 12, null],
  ['P056', 105, null, null], ['P057', 128, 6, 6], ['P058', 120, 10, 10], ['P059', 110, null, null], ['P066', 100, 8, null], ['P067', 104, 15, 15], ['P068', null, null, null], ['P070', null, null, null], ['P071', 120, 20],
  ['P074', 105, 20, 20], ['P076', 170, 40, null], ['P077', 99, 10, 10], ['P078', 127, 7, 7], ['P081', 140, 15, 15], ['P082', 120, 10, null], ['P083', 120, null, null], ['P085', 120, 10, null], ['P092', 85, 18, null],
  ['P093', 150, 16, 16], ['P096', null, null, null], ['P098', 120, 8.5, null], ['P100', 118, 11], ['P101', 120, 11, 9], ['P105', 133, 15], ['P114', 176, null, null], ['P115', 110, 12.5, null], ['P116', 90, 9, null],
  ['P117', 116, 9, null], ['P118', 100, null, null], ['P119', 80, null, null], ['P120', 95, 10, 10], ['P121', 150, 10, null], ['P122', 117, 18.5, 18.5],
  ['F003', 122, null, null], ['F005', 244, null, null], ['F014', 160, null, null], ['F021', 160, null, null], ['F025', 122, null, null]];
export const ROAD = [['P009', 170], ['P028', 110], ['P031', 130], ['P035', 300], ['P066', 170], ['P074', 130], ['P118', 150], ['P120', 120]];
export const GATE_PROBLEM = ['P009', 'P011', 'P013', 'P028', 'P030', 'P095'];
export const GATE_FINE = ['P027', 'P032', 'P035', 'P048', 'P085'];
export const DOUBLE = ['P081', 'F005', 'F007', 'F011', 'F019', 'F028'];
