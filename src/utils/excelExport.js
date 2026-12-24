import * as XLSX from 'xlsx';
import { calculateTeamLeaderboard, STARTING_PURSE_CR } from './fantasyScoring';

const CURRENCY_FMT = '"₹"#,##0.00" Cr"';
const NUMBER_FMT = '#,##0.00';
const INT_FMT = '#,##0';

/**
 * Sanitize a string for use as an Excel worksheet name (max 31 chars, no invalid chars).
 */
function sanitizeSheetName(raw, usedNames) {
  let clean = String(raw || 'Team')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) clean = 'Team';
  clean = clean.slice(0, 31);

  let candidate = clean;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Sanitize a string for download filename.
 */
function sanitizeFileName(raw) {
  return String(raw || 'report')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'report';
}

function setCellFormat(ws, cellAddress, numFmt) {
  if (ws[cellAddress]) {
    ws[cellAddress].z = numFmt;
  }
}

function setFormulaCell(ws, cellAddress, formula, cachedValue, numFmt) {
  ws[cellAddress] = {
    t: 'n',
    f: formula,
    v: Number(cachedValue) || 0,
    z: numFmt,
  };
}

function buildTeamSummarySheet(entry, totalTeams) {
  const rows = [
    ['APL AUCTION 2026 — TEAM SUMMARY'],
    [],
    ['Metric', 'Value'],
    ['Team Name', entry.teamName],
    ['Team Owner', entry.ownerName],
    ['Total Squad Players', entry.totalPlayers],
    ['Available Squad Slots', entry.availableSlots],
    ['Total Purse (₹ Cr)', entry.totalPurse],
    ['Amount Spent (₹ Cr)', entry.amountSpent],
    ['Remaining Purse (₹ Cr)', entry.remainingPurse],
    ['Main Auction Purchases', entry.mainAuctionCount],
    ['Re-Auction Purchases', entry.reAuctionCount],
    ['Total Fantasy Score', entry.totalFantasyScore],
    ['Team Ranking', totalTeams ? `#${entry.rank} of ${totalTeams}` : `#${entry.rank}`],
    ['Generated At', new Date().toLocaleString()],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 28 }, { wch: 28 }];

  setCellFormat(ws, 'B6', INT_FMT);
  setCellFormat(ws, 'B7', INT_FMT);
  setCellFormat(ws, 'B8', CURRENCY_FMT);
  setCellFormat(ws, 'B9', CURRENCY_FMT);
  setCellFormat(ws, 'B10', CURRENCY_FMT);
  setCellFormat(ws, 'B11', INT_FMT);
  setCellFormat(ws, 'B12', INT_FMT);
  setCellFormat(ws, 'B13', NUMBER_FMT);

  return ws;
}

function buildPlayerListSheet(entry) {
  const header = [
    'Player Name',
    'Player Role',
    'Country / IPL Team',
    'Batting Style',
    'Bowling Style',
    'Base Price (₹ Cr)',
    'Final Purchased Price (₹ Cr)',
    'Auction Status',
    'Fantasy Score',
  ];

  const dataRows = entry.players.map((p) => {
    const teamCountry = p.iplTeam && p.country
      ? `${p.country} / ${p.iplTeam}`
      : (p.iplTeam || p.country || 'N/A');
    return [
      p.name,
      p.role,
      teamCountry,
      p.battingStyle || 'Not Specified',
      p.bowlingStyle || 'Not Specified',
      Number(p.basePrice) || 0.25,
      Number(p.soldPrice) || 0,
      p.auctionStatus || 'Sold',
      Number(p.fantasyScore) || 0,
    ];
  });

  const rows = [header, ...dataRows];

  // Add Excel formula totals row if players exist
  if (dataRows.length > 0) {
    rows.push([`TOTAL (${dataRows.length} Players)`, '', '', '', '', 0, 0, '', 0]);
  } else {
    rows.push(['No players purchased yet', '', '', '', '', 0, 0, '-', 0]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 26 },
    { wch: 15 },
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 24 },
    { wch: 16 },
    { wch: 15 },
  ];

  const totalRow = rows.length;
  for (let r = 2; r <= totalRow; r++) {
    setCellFormat(ws, `F${r}`, CURRENCY_FMT);
    setCellFormat(ws, `G${r}`, CURRENCY_FMT);
    setCellFormat(ws, `I${r}`, NUMBER_FMT);
  }

  if (dataRows.length > 0) {
    const lastDataRow = dataRows.length + 1;
    const sumBase = entry.players.reduce((s, p) => s + (Number(p.basePrice) || 0.25), 0);
    setFormulaCell(ws, `F${totalRow}`, `SUM(F2:F${lastDataRow})`, sumBase, CURRENCY_FMT);
    setFormulaCell(ws, `G${totalRow}`, `SUM(G2:G${lastDataRow})`, entry.amountSpent, CURRENCY_FMT);
    setFormulaCell(ws, `I${totalRow}`, `SUM(I2:I${lastDataRow})`, entry.totalFantasyScore, NUMBER_FMT);
  }

  return ws;
}

function buildRoleDistributionSheet(entry) {
  const rd = entry.roleDistribution;
  const roleTotal = rd.batsmen + rd.bowlers + rd.allRounders + rd.wicketkeepers;
  const natTotal = rd.overseas + rd.indian;
  const rows = [
    ['APL AUCTION 2026 — ROLE & NATIONALITY DISTRIBUTION'],
    [],
    ['Category', 'Count'],
    ['Total Batsmen', rd.batsmen],
    ['Total Bowlers', rd.bowlers],
    ['Total All-rounders', rd.allRounders],
    ['Total Wicketkeepers', rd.wicketkeepers],
    ['Total Squad (By Role)', roleTotal],
    [],
    ['Nationality Breakdown', 'Count'],
    ['Total Overseas Players', rd.overseas],
    ['Total Indian Players', rd.indian],
    ['Total Squad (By Nationality)', natTotal],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 30 }, { wch: 14 }];

  ['B4', 'B5', 'B6', 'B7', 'B11', 'B12'].forEach((addr) => {
    setCellFormat(ws, addr, INT_FMT);
  });
  setFormulaCell(ws, 'B8', 'SUM(B4:B7)', roleTotal, INT_FMT);
  setFormulaCell(ws, 'B13', 'SUM(B11:B12)', natTotal, INT_FMT);

  return ws;
}

function buildCombinedTeamSheet(entry, totalTeams) {
  const rd = entry.roleDistribution;
  const rows = [
    [`${entry.teamName} — TEAM REPORT (Rank #${entry.rank} of ${totalTeams})`],
    [],
    ['Team Name', entry.teamName, 'Team Owner', entry.ownerName],
    ['Total Purse (₹ Cr)', entry.totalPurse, 'Amount Spent (₹ Cr)', entry.amountSpent],
    ['Remaining Purse (₹ Cr)', entry.remainingPurse, 'Total Fantasy Score', entry.totalFantasyScore],
    ['Total Players', entry.totalPlayers, 'Available Slots', entry.availableSlots],
    [],
    ['ROLE DISTRIBUTION'],
    ['Batsmen', 'Bowlers', 'All-rounders', 'Wicketkeepers', 'Overseas', 'Indian'],
    [rd.batsmen, rd.bowlers, rd.allRounders, rd.wicketkeepers, rd.overseas, rd.indian],
    [],
    ['COMPLETE PLAYER LIST'],
    [
      'Player Name',
      'Player Role',
      'Country / IPL Team',
      'Batting Style',
      'Bowling Style',
      'Base Price (₹ Cr)',
      'Final Purchased Price (₹ Cr)',
      'Auction Status',
      'Fantasy Score',
    ],
  ];

  const startDataRow = rows.length + 1;
  entry.players.forEach((p) => {
    const teamCountry = p.iplTeam && p.country
      ? `${p.country} / ${p.iplTeam}`
      : (p.iplTeam || p.country || 'N/A');
    rows.push([
      p.name,
      p.role,
      teamCountry,
      p.battingStyle || 'Not Specified',
      p.bowlingStyle || 'Not Specified',
      Number(p.basePrice) || 0.25,
      Number(p.soldPrice) || 0,
      p.auctionStatus || 'Sold',
      Number(p.fantasyScore) || 0,
    ]);
  });

  if (entry.players.length > 0) {
    rows.push([`TOTAL (${entry.players.length} Players)`, '', '', '', '', 0, 0, '', 0]);
  } else {
    rows.push(['No players purchased yet', '', '', '', '', 0, 0, '-', 0]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 26 },
    { wch: 15 },
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 24 },
    { wch: 16 },
    { wch: 15 },
  ];

  setCellFormat(ws, 'B4', CURRENCY_FMT);
  setCellFormat(ws, 'D4', CURRENCY_FMT);
  setCellFormat(ws, 'B5', CURRENCY_FMT);
  setCellFormat(ws, 'D5', NUMBER_FMT);
  setCellFormat(ws, 'B6', INT_FMT);
  setCellFormat(ws, 'D6', INT_FMT);

  const lastRow = rows.length;
  for (let r = startDataRow; r <= lastRow; r++) {
    setCellFormat(ws, `F${r}`, CURRENCY_FMT);
    setCellFormat(ws, `G${r}`, CURRENCY_FMT);
    setCellFormat(ws, `I${r}`, NUMBER_FMT);
  }

  if (entry.players.length > 0) {
    const endDataRow = lastRow - 1;
    const sumBase = entry.players.reduce((s, p) => s + (Number(p.basePrice) || 0.25), 0);
    setFormulaCell(ws, `F${lastRow}`, `SUM(F${startDataRow}:F${endDataRow})`, sumBase, CURRENCY_FMT);
    setFormulaCell(ws, `G${lastRow}`, `SUM(G${startDataRow}:G${endDataRow})`, entry.amountSpent, CURRENCY_FMT);
    setFormulaCell(ws, `I${lastRow}`, `SUM(I${startDataRow}:I${endDataRow})`, entry.totalFantasyScore, NUMBER_FMT);
  }

  return ws;
}

/**
 * Download a 3-sheet Excel (.xlsx) report for a single team owner.
 */
export function exportTeamExcel(teamsOrEntry, myTeamId = null, options = {}) {
  const startingPurse = options.startingPurse || STARTING_PURSE_CR;
  let entry = null;
  let totalTeams = 1;

  if (Array.isArray(teamsOrEntry)) {
    const leaderboard = calculateTeamLeaderboard(teamsOrEntry, startingPurse);
    totalTeams = leaderboard.length;
    entry = leaderboard.find((t) => String(t.teamId) === String(myTeamId)) || leaderboard[0];
  } else {
    entry = teamsOrEntry;
    totalTeams = options.totalTeams || 1;
  }

  if (!entry) {
    alert('No team data available to export.');
    return;
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, buildTeamSummarySheet(entry, totalTeams), 'Team Summary');
  XLSX.utils.book_append_sheet(wb, buildPlayerListSheet(entry), 'Complete Player List');
  XLSX.utils.book_append_sheet(wb, buildRoleDistributionSheet(entry), 'Role Distribution');

  const suffix = options.roomCode ? `_${sanitizeFileName(options.roomCode)}` : '';
  const filename = `APL_2026_${sanitizeFileName(entry.teamName)}${suffix}.xlsx`;
  XLSX.writeFile(wb, filename);
}

/**
 * Download complete Admin Excel (.xlsx) workbook containing:
 *  - Auction Summary (all teams leaderboard + role totals)
 *  - All Sold Players (every sold/re-auctioned player)
 *  - One dedicated sheet per team
 */
export function exportAllTeamsExcel(teams = [], roomCode = 'ALL', options = {}) {
  const startingPurse = options.startingPurse || STARTING_PURSE_CR;
  const leaderboard = calculateTeamLeaderboard(teams, startingPurse);

  if (leaderboard.length === 0) {
    alert('No teams available to export.');
    return;
  }

  const wb = XLSX.utils.book_new();
  const usedNames = new Set(['auction summary', 'all sold players']);

  // Sheet 1: Auction Summary
  const summaryRows = [
    [`APL AUCTION 2026 — COMPLETE AUCTION SUMMARY (Room: ${roomCode || 'SOLO'})`],
    [`Generated At: ${new Date().toLocaleString()}`],
    [],
    [
      'Rank',
      'Team Name',
      'Team Owner',
      'Total Players',
      'Total Purse (₹ Cr)',
      'Amount Spent (₹ Cr)',
      'Remaining Purse (₹ Cr)',
      'Main Auction',
      'Re-Auctioned',
      'Batsmen',
      'Bowlers',
      'All-rounders',
      'Wicketkeepers',
      'Overseas',
      'Indian',
      'Total Fantasy Score',
    ],
  ];

  leaderboard.forEach((entry) => {
    const rd = entry.roleDistribution;
    summaryRows.push([
      entry.rank,
      entry.teamName,
      entry.ownerName,
      entry.totalPlayers,
      entry.totalPurse,
      entry.amountSpent,
      entry.remainingPurse,
      entry.mainAuctionCount,
      entry.reAuctionCount,
      rd.batsmen,
      rd.bowlers,
      rd.allRounders,
      rd.wicketkeepers,
      rd.overseas,
      rd.indian,
      entry.totalFantasyScore,
    ]);
  });

  const lastTeamRow = summaryRows.length;
  summaryRows.push(['', 'TOTAL', '', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  const summaryWs = XLSX.utils.aoa_to_sheet(summaryRows);
  summaryWs['!cols'] = [
    { wch: 8 }, { wch: 22 }, { wch: 20 }, { wch: 13 },
    { wch: 18 }, { wch: 19 }, { wch: 21 }, { wch: 13 },
    { wch: 13 }, { wch: 10 }, { wch: 10 }, { wch: 13 },
    { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 19 },
  ];
  for (let r = 5; r <= lastTeamRow; r++) {
    setCellFormat(summaryWs, `E${r}`, CURRENCY_FMT);
    setCellFormat(summaryWs, `F${r}`, CURRENCY_FMT);
    setCellFormat(summaryWs, `G${r}`, CURRENCY_FMT);
    setCellFormat(summaryWs, `P${r}`, NUMBER_FMT);
  }
  const sumRow = summaryRows.length;
  const colTotals = [
    ['D', leaderboard.reduce((s, e) => s + e.totalPlayers, 0), INT_FMT],
    ['E', leaderboard.reduce((s, e) => s + e.totalPurse, 0), CURRENCY_FMT],
    ['F', leaderboard.reduce((s, e) => s + e.amountSpent, 0), CURRENCY_FMT],
    ['G', leaderboard.reduce((s, e) => s + e.remainingPurse, 0), CURRENCY_FMT],
    ['H', leaderboard.reduce((s, e) => s + e.mainAuctionCount, 0), INT_FMT],
    ['I', leaderboard.reduce((s, e) => s + e.reAuctionCount, 0), INT_FMT],
    ['J', leaderboard.reduce((s, e) => s + e.roleDistribution.batsmen, 0), INT_FMT],
    ['K', leaderboard.reduce((s, e) => s + e.roleDistribution.bowlers, 0), INT_FMT],
    ['L', leaderboard.reduce((s, e) => s + e.roleDistribution.allRounders, 0), INT_FMT],
    ['M', leaderboard.reduce((s, e) => s + e.roleDistribution.wicketkeepers, 0), INT_FMT],
    ['N', leaderboard.reduce((s, e) => s + e.roleDistribution.overseas, 0), INT_FMT],
    ['O', leaderboard.reduce((s, e) => s + e.roleDistribution.indian, 0), INT_FMT],
    ['P', leaderboard.reduce((s, e) => s + e.totalFantasyScore, 0), NUMBER_FMT],
  ];
  colTotals.forEach(([col, val, fmt]) => {
    setFormulaCell(summaryWs, `${col}${sumRow}`, `SUM(${col}5:${col}${lastTeamRow})`, val, fmt);
  });
  XLSX.utils.book_append_sheet(wb, summaryWs, 'Auction Summary');

  // Sheet 2: All Sold Players
  const allPlayersRows = [
    [
      'Winning Team',
      'Team Owner',
      'Player Name',
      'Player Role',
      'Country / IPL Team',
      'Base Price (₹ Cr)',
      'Final Purchased Price (₹ Cr)',
      'Auction Status',
      'Fantasy Score',
    ],
  ];

  let allBaseSum = 0;
  let allPaidSum = 0;
  let allFantasySum = 0;
  leaderboard.forEach((entry) => {
    entry.players.forEach((p) => {
      const teamCountry = p.iplTeam && p.country
        ? `${p.country} / ${p.iplTeam}`
        : (p.iplTeam || p.country || 'N/A');
      const base = Number(p.basePrice) || 0.25;
      const paid = Number(p.soldPrice) || 0;
      const score = Number(p.fantasyScore) || 0;
      allBaseSum += base;
      allPaidSum += paid;
      allFantasySum += score;
      allPlayersRows.push([
        entry.teamName,
        entry.ownerName,
        p.name,
        p.role,
        teamCountry,
        base,
        paid,
        p.auctionStatus || 'Sold',
        score,
      ]);
    });
  });

  const soldCount = allPlayersRows.length - 1;
  if (soldCount > 0) {
    allPlayersRows.push([`TOTAL (${soldCount} Sold)`, '', '', '', '', 0, 0, '', 0]);
  } else {
    allPlayersRows.push(['No players sold yet', '', '', '', '', 0, 0, '-', 0]);
  }

  const allPlayersWs = XLSX.utils.aoa_to_sheet(allPlayersRows);
  allPlayersWs['!cols'] = [
    { wch: 22 }, { wch: 20 }, { wch: 26 }, { wch: 15 },
    { wch: 24 }, { wch: 18 }, { wch: 24 }, { wch: 15 }, { wch: 15 },
  ];
  for (let r = 2; r <= allPlayersRows.length; r++) {
    setCellFormat(allPlayersWs, `F${r}`, CURRENCY_FMT);
    setCellFormat(allPlayersWs, `G${r}`, CURRENCY_FMT);
    setCellFormat(allPlayersWs, `I${r}`, NUMBER_FMT);
  }
  if (soldCount > 0) {
    const lastData = soldCount + 1;
    const totalR = allPlayersRows.length;
    setFormulaCell(allPlayersWs, `F${totalR}`, `SUM(F2:F${lastData})`, allBaseSum, CURRENCY_FMT);
    setFormulaCell(allPlayersWs, `G${totalR}`, `SUM(G2:G${lastData})`, allPaidSum, CURRENCY_FMT);
    setFormulaCell(allPlayersWs, `I${totalR}`, `SUM(I2:I${lastData})`, allFantasySum, NUMBER_FMT);
  }
  XLSX.utils.book_append_sheet(wb, allPlayersWs, 'All Sold Players');

  // Dedicated Sheet per Team
  leaderboard.forEach((entry) => {
    const sheetName = sanitizeSheetName(entry.teamName, usedNames);
    XLSX.utils.book_append_sheet(wb, buildCombinedTeamSheet(entry, leaderboard.length), sheetName);
  });

  const filename = `APL_2026_All_Teams_${sanitizeFileName(roomCode || 'Report')}.xlsx`;
  XLSX.writeFile(wb, filename);
}
