const express = require('express');
const router = express.Router();
const ExcelJS = require('exceljs');
const db = require('../db');
const fs = require('fs');
const path = require('path');
const { authenticateToken } = require('../middleware/auth');
const { requireMinRole } = require('../middleware/roles');

// Helper to write professional-grade styled Excel tables
async function sendExcelWorkbook(res, workbook, filename) {
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
}

function buildStyledSheet(ws, title, subtitle, columnsInfo, dataRows, addTotalsCallback = null) {
  // Enable gridlines explicitly
  ws.views = [{ showGridLines: true }];

  // 1. Title Block (Merged banner styling)
  ws.mergeCells('A2:L2');
  const titleCell = ws.getCell('A2');
  titleCell.value = title;
  titleCell.font = { name: 'Segoe UI', size: 16, bold: true, color: { argb: 'FF1F4E78' } };
  titleCell.alignment = { vertical: 'middle' };

  ws.mergeCells('A3:L3');
  const subCell = ws.getCell('A3');
  subCell.value = subtitle;
  subCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF595959' } };
  subCell.alignment = { vertical: 'middle' };

  ws.mergeCells('A4:L4');
  const dateCell = ws.getCell('A4');
  dateCell.value = `Exported At: ${new Date().toLocaleString()}`;
  dateCell.font = { name: 'Segoe UI', size: 9, color: { argb: 'FF7F7F7F' } };
  dateCell.alignment = { vertical: 'middle' };

  // Row heights for header spacing
  ws.getRow(2).height = 26;
  ws.getRow(3).height = 18;
  ws.getRow(4).height = 16;
  ws.getRow(5).height = 12; // spacer

  // 2. Table Headers row
  const headerRowNumber = 6;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.height = 28;

  columnsInfo.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F4E78' } // Classic dark blue primary color
    };
    cell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: col.align || 'left' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFBDC3C7' } },
      bottom: { style: 'medium', color: { argb: 'FF0F243E' } },
      left: { style: 'thin', color: { argb: 'FFBDC3C7' } },
      right: { style: 'thin', color: { argb: 'FFBDC3C7' } }
    };
  });

  // Enable Auto-filters on header row for smart search/filtering
  ws.autoFilter = {
    from: {
      row: headerRowNumber,
      column: 1
    },
    to: {
      row: headerRowNumber,
      column: columnsInfo.length
    }
  };

  // 3. Write Data Rows
  let currentRowNumber = 7;
  dataRows.forEach((rowData, rIdx) => {
    const row = ws.getRow(currentRowNumber);
    row.height = 20;
    const isEven = rIdx % 2 === 0;

    columnsInfo.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      let val = rowData[col.key];
      if (col.formatter) {
        val = col.formatter(val);
      }
      cell.value = val === undefined || val === null ? '' : val;

      // Font & Alignment
      cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF2C3E50' } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: col.wrap || false };

      // Zebra striping
      if (isEven) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF2F6FA' } // very soft light grey-blue tint
        };
      } else {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFFFFFF' }
        };
      }

      // Gridline borders
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        right: { style: 'thin', color: { argb: 'FFE0E0E0' } }
      };

      // Cell format types
      if (col.type === 'number' && typeof val === 'number') {
        cell.numFmt = '#,##0.00';
      } else if (col.type === 'integer' && typeof val === 'number') {
        cell.numFmt = '#,##0';
      }
    });
    currentRowNumber++;
  });

  // 4. Totals & Summary Row (optional callback)
  if (addTotalsCallback && dataRows.length > 0) {
    addTotalsCallback(ws, currentRowNumber, 7);
  }

  // 5. Dynamic column width calculations
  columnsInfo.forEach((col, cIdx) => {
    let maxLen = col.header.length;
    dataRows.forEach(rowData => {
      let val = rowData[col.key];
      if (col.formatter) val = col.formatter(val);
      const strVal = val !== undefined && val !== null ? String(val) : '';
      if (strVal.length > maxLen) maxLen = strVal.length;
    });
    ws.getColumn(cIdx + 1).width = Math.min(Math.max(maxLen + 3, col.width || 10), 45);
  });
}

// GET /api/export/downtime
router.get('/downtime', authenticateToken, requireMinRole('supervisor'), async (req, res) => {
  const { date, machine_id, operator_id, season_id } = req.query;

  let query = `
    SELECT 
      d.id, date(d.started_at) as date,
      m.name as machine, l.name as line,
      u.full_name as operator,
      st.name as stop_type, st.category,
      d.started_at, d.ended_at,
      ROUND(d.duration_minutes, 2) as duration_minutes,
      d.notes,
      d.photo_path,
      CASE WHEN d.modified_by IS NOT NULL THEN 'Yes' ELSE 'No' END as was_modified
    FROM downtime_logs d
    JOIN lines l ON d.line_id = l.id
    JOIN machines m ON l.machine_id = m.id
    JOIN users u ON d.logged_by = u.id
    JOIN stop_types st ON d.stop_type_id = st.id
    WHERE 1=1
  `;
  const params = [];
  if (date) { query += ' AND date(d.started_at) = ?'; params.push(date); }
  if (machine_id) { query += ' AND m.id = ?'; params.push(machine_id); }
  if (operator_id) { query += ' AND d.logged_by = ?'; params.push(operator_id); }
  if (season_id) { query += ' AND d.season_id = ?'; params.push(season_id); }
  query += ' ORDER BY d.started_at DESC';

  const rows = db.prepare(query).all(...params);

  const workbook = new ExcelJS.Workbook();

  // ── Calculate KPI Summary Sheet ──
  const machines = db.prepare('SELECT * FROM machines WHERE is_active = 1').all();
  const kpiRows = [];

  machines.forEach(m => {
    if (machine_id && m.id !== parseInt(machine_id)) return;

    let whereClause = 'WHERE l.machine_id = ? AND d.ended_at IS NOT NULL';
    const kpiParams = [m.id];
    if (date) { whereClause += ' AND date(d.started_at) = ?'; kpiParams.push(date); }
    if (season_id) { whereClause += ' AND d.season_id = ?'; kpiParams.push(season_id); }

    const faults = db.prepare(`
      SELECT d.duration_minutes, d.started_at, d.ended_at
      FROM downtime_logs d
      JOIN lines l ON d.line_id = l.id
      ${whereClause}
      ORDER BY d.started_at
    `).all(...kpiParams);

    const total_dt = faults.reduce((s, f) => s + (f.duration_minutes || 0), 0);
    const mttr = faults.length ? total_dt / faults.length : null;
    let total_op = 0;
    for (let i = 1; i < faults.length; i++) {
      const gap = (new Date(faults[i].started_at + ' UTC') - new Date(faults[i - 1].ended_at + ' UTC')) / 60000;
      if (gap > 0) total_op += gap;
    }
    const mtbf = faults.length > 1 ? total_op / (faults.length - 1) : null;

    kpiRows.push({
      Machine: m.name,
      'Fault Count': faults.length,
      'Total Downtime (min)': Math.round(total_dt * 100) / 100,
      'MTBF (min)': mtbf ? Math.round(mtbf * 100) / 100 : 'N/A',
      'MTTR (min)': mttr ? Math.round(mttr * 100) / 100 : 'N/A',
      'Period': date ? date : 'All Time'
    });
  });

  const worksheetKPI = workbook.addWorksheet('KPI Summary');
  const columnsInfoKPI = [
    { header: 'Machine Name', key: 'Machine', width: 22 },
    { header: 'Stoppage Count', key: 'Fault Count', width: 16, align: 'right', type: 'integer' },
    { header: 'Total Downtime (min)', key: 'Total Downtime (min)', width: 22, align: 'right', type: 'number' },
    { header: 'MTBF (min)', key: 'MTBF (min)', width: 16, align: 'right', formatter: val => typeof val === 'number' ? val : 'N/A' },
    { header: 'MTTR (min)', key: 'MTTR (min)', width: 16, align: 'right', formatter: val => typeof val === 'number' ? val : 'N/A' },
    { header: 'Reporting Period', key: 'Period', width: 18, align: 'center' }
  ];

  buildStyledSheet(
    worksheetKPI,
    'AgroSync Machine KPI Performance',
    `Overall machine effectiveness metrics. Period: ${date || 'All Time'}`,
    columnsInfoKPI,
    kpiRows,
    (ws, currentRowNum, startRowNum) => {
      const totalRow = ws.getRow(currentRowNum);
      totalRow.height = 22;

      const labelCell = totalRow.getCell(1);
      labelCell.value = 'Total summary:';
      labelCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
      labelCell.alignment = { vertical: 'middle' };

      const countCell = totalRow.getCell(2);
      countCell.value = { formula: `SUM(B${startRowNum}:B${currentRowNum - 1})` };
      countCell.font = { name: 'Segoe UI', size: 10, bold: true };
      countCell.alignment = { vertical: 'middle', horizontal: 'right' };
      countCell.numFmt = '#,##0';
      countCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      countCell.border = { top: { style: 'thin', color: { argb: 'FF1F4E78' } }, bottom: { style: 'double', color: { argb: 'FF1F4E78' } } };

      const dtCell = totalRow.getCell(3);
      dtCell.value = { formula: `SUM(C${startRowNum}:C${currentRowNum - 1})` };
      dtCell.font = { name: 'Segoe UI', size: 10, bold: true };
      dtCell.alignment = { vertical: 'middle', horizontal: 'right' };
      dtCell.numFmt = '#,##0.00';
      dtCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      dtCell.border = { top: { style: 'thin', color: { argb: 'FF1F4E78' } }, bottom: { style: 'double', color: { argb: 'FF1F4E78' } } };
    }
  );

  const worksheet = workbook.addWorksheet('Downtime Logs');

  // Format datetimes to extract the time part only
  const timeFormatter = val => {
    if (!val) return '—';
    const parts = val.split(' ');
    return parts.length > 1 ? parts[1] : val;
  };

  const columnsInfo = [
    { header: 'Date', key: 'date', width: 12, align: 'center' },
    { header: 'Machine', key: 'machine', width: 18 },
    { header: 'Line', key: 'line', width: 12 },
    { header: 'Operator', key: 'operator', width: 22 },
    { header: 'Stop Type', key: 'stop_type', width: 20 },
    { header: 'Category', key: 'category', width: 15, align: 'center' },
    { header: 'Start Time', key: 'started_at', width: 15, align: 'center', formatter: timeFormatter },
    { header: 'End Time', key: 'ended_at', width: 15, align: 'center', formatter: timeFormatter },
    { header: 'Duration (min)', key: 'duration_minutes', width: 15, align: 'right', type: 'number' },
    { header: 'Notes', key: 'notes', width: 35, wrap: true }
  ];

  buildStyledSheet(
    worksheet,
    'AgroSync Downtime Tracker',
    `Detailed log of system stoppages. Filtered by: Date=${date || 'All'}, Machine=${machine_id || 'All'}`,
    columnsInfo,
    rows,
    (ws, currentRowNum, startRowNum) => {
      const totalRow = ws.getRow(currentRowNum);
      totalRow.height = 22;
      const labelCell = totalRow.getCell(8); // End Time col (column H)
      labelCell.value = 'Total Stoppages:';
      labelCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
      labelCell.alignment = { vertical: 'middle', horizontal: 'right' };

      const sumCell = totalRow.getCell(9); // duration_minutes col (column I)
      sumCell.value = { formula: `SUM(I${startRowNum}:I${currentRowNum - 1})` };
      sumCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
      sumCell.alignment = { vertical: 'middle', horizontal: 'right' };
      sumCell.numFmt = '#,##0.00';
      sumCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      sumCell.border = {
        top: { style: 'thin', color: { argb: 'FF1F4E78' } },
        bottom: { style: 'double', color: { argb: 'FF1F4E78' } }
      };
    }
  );

  // ── Create Second Sheet for Fault Photos ──
  const photosRows = rows.filter(r => r.photo_path);
  if (photosRows.length > 0) {
    const wsPhotos = workbook.addWorksheet('Fault Photos');
    wsPhotos.views = [{ showGridLines: true }];

    // Title Block
    wsPhotos.mergeCells('A2:F2');
    const titleCell = wsPhotos.getCell('A2');
    titleCell.value = 'AgroSync Fault Photos';
    titleCell.font = { name: 'Segoe UI', size: 16, bold: true, color: { argb: 'FF1F4E78' } };
    titleCell.alignment = { vertical: 'middle' };

    wsPhotos.mergeCells('A3:F3');
    const subCell = wsPhotos.getCell('A3');
    subCell.value = 'Visual attachments register for logged stoppages. Row images are embedded natively.';
    subCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF595959' } };
    subCell.alignment = { vertical: 'middle' };

    // Headers on row 5
    const headers = ['Machine', 'Line', 'Stop Type', 'Operator', 'Logged At', 'Fault Photo Preview'];
    const headerRow = wsPhotos.getRow(5);
    headerRow.height = 26;
    headers.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E78' }
      };
      cell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    let currentPhotoRowNum = 6;
    photosRows.forEach((r, idx) => {
      const row = wsPhotos.getRow(currentPhotoRowNum);
      row.height = 110; // set tall row height to accommodate image

      const machineCell = row.getCell(1);
      machineCell.value = r.machine;
      machineCell.alignment = { vertical: 'middle', horizontal: 'left' };

      const lineCell = row.getCell(2);
      lineCell.value = r.line;
      lineCell.alignment = { vertical: 'middle', horizontal: 'left' };

      const typeCell = row.getCell(3);
      typeCell.value = r.stop_type;
      typeCell.alignment = { vertical: 'middle', horizontal: 'left' };

      const opCell = row.getCell(4);
      opCell.value = r.operator;
      opCell.alignment = { vertical: 'middle', horizontal: 'left' };

      const timeCell = row.getCell(5);
      timeCell.value = r.started_at;
      timeCell.alignment = { vertical: 'middle', horizontal: 'center' };

      // Set borders, fonts, and zebra fills
      for (let i = 1; i <= 6; i++) {
        const cell = row.getCell(i);
        cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF2C3E50' } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          right: { style: 'thin', color: { argb: 'FFE0E0E0' } }
        };
        if (idx % 2 === 0) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF2F6FA' }
          };
        } else {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFFFFFF' }
          };
        }
      }

      // Add the photo
      if (r.photo_path) {
        const filename = r.photo_path.replace('/uploads/', '');
        const fullLocalPath = path.join(__dirname, '..', '..', 'uploads', filename);
        if (fs.existsSync(fullLocalPath)) {
          try {
            const ext = path.extname(fullLocalPath).toLowerCase().replace('.', '');
            const validExts = ['jpeg', 'jpg', 'png', 'gif'];
            const targetExt = ext === 'jpg' ? 'jpeg' : ext;
            if (validExts.includes(ext)) {
              const imageId = workbook.addImage({
                filename: fullLocalPath,
                extension: targetExt
              });
              wsPhotos.addImage(imageId, {
                tl: { col: 5, row: currentPhotoRowNum - 1, xOffset: 5, yOffset: 5 },
                br: { col: 6, row: currentPhotoRowNum, xOffset: -5, yOffset: -5 },
                editAs: 'oneCell'
              });
            }
          } catch (err) {
            console.error('Error adding image to excel:', err);
            row.getCell(6).value = 'Error loading image';
          }
        } else {
          row.getCell(6).value = 'File not found';
        }
      }

      currentPhotoRowNum++;
    });

    // Set columns widths for photos sheet
    wsPhotos.getColumn(1).width = 18;
    wsPhotos.getColumn(2).width = 15;
    wsPhotos.getColumn(3).width = 18;
    wsPhotos.getColumn(4).width = 18;
    wsPhotos.getColumn(5).width = 22;
    wsPhotos.getColumn(6).width = 25; // column for the image preview
  }

  await sendExcelWorkbook(res, workbook, `downtime_${date || 'all'}.xlsx`);
});

// GET /api/export/kpi
router.get('/kpi', authenticateToken, requireMinRole('supervisor'), async (req, res) => {
  const { date, month } = req.query;

  const machines = db.prepare('SELECT * FROM machines WHERE is_active = 1').all();
  const rows = [];

  machines.forEach(m => {
    let whereClause = 'WHERE l.machine_id = ? AND d.ended_at IS NOT NULL';
    const params = [m.id];
    if (date) { whereClause += ' AND date(d.started_at) = ?'; params.push(date); }
    if (month) { whereClause += " AND strftime('%Y-%m', d.started_at) = ?"; params.push(month); }

    const faults = db.prepare(`
      SELECT d.duration_minutes, d.started_at, d.ended_at
      FROM downtime_logs d
      JOIN lines l ON d.line_id = l.id
      ${whereClause}
      ORDER BY d.started_at
    `).all(...params);

    const total_dt = faults.reduce((s, f) => s + (f.duration_minutes || 0), 0);
    const mttr = faults.length ? total_dt / faults.length : null;
    let total_op = 0;
    for (let i = 1; i < faults.length; i++) {
      const gap = (new Date(faults[i].started_at + ' UTC') - new Date(faults[i - 1].ended_at + ' UTC')) / 60000;
      if (gap > 0) total_op += gap;
    }
    const mtbf = faults.length > 1 ? total_op / (faults.length - 1) : null;

    rows.push({
      Machine: m.name,
      'Fault Count': faults.length,
      'Total Downtime (min)': Math.round(total_dt * 100) / 100,
      'MTBF (min)': mtbf ? Math.round(mtbf * 100) / 100 : 'N/A',
      'MTTR (min)': mttr ? Math.round(mttr * 100) / 100 : 'N/A',
      'Period': date || month || 'All Time'
    });
  });

  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('KPI Summary');

  const columnsInfo = [
    { header: 'Machine Name', key: 'Machine', width: 22 },
    { header: 'Stoppage Count', key: 'Fault Count', width: 16, align: 'right', type: 'integer' },
    { header: 'Total Downtime (min)', key: 'Total Downtime (min)', width: 22, align: 'right', type: 'number' },
    { header: 'MTBF (min)', key: 'MTBF (min)', width: 16, align: 'right', formatter: val => typeof val === 'number' ? val : 'N/A' },
    { header: 'MTTR (min)', key: 'MTTR (min)', width: 16, align: 'right', formatter: val => typeof val === 'number' ? val : 'N/A' },
    { header: 'Reporting Period', key: 'Period', width: 18, align: 'center' }
  ];

  buildStyledSheet(
    worksheet,
    'AgroSync Machine KPI Performance',
    `Overall machine effectiveness metrics. Period: ${date || month || 'All Time'}`,
    columnsInfo,
    rows,
    (ws, currentRowNum, startRowNum) => {
      const totalRow = ws.getRow(currentRowNum);
      totalRow.height = 22;

      const labelCell = totalRow.getCell(1);
      labelCell.value = 'Total summary:';
      labelCell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
      labelCell.alignment = { vertical: 'middle' };

      const countCell = totalRow.getCell(2);
      countCell.value = { formula: `SUM(B${startRowNum}:B${currentRowNum - 1})` };
      countCell.font = { name: 'Segoe UI', size: 10, bold: true };
      countCell.alignment = { vertical: 'middle', horizontal: 'right' };
      countCell.numFmt = '#,##0';
      countCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      countCell.border = { top: { style: 'thin', color: { argb: 'FF1F4E78' } }, bottom: { style: 'double', color: { argb: 'FF1F4E78' } } };

      const dtCell = totalRow.getCell(3);
      dtCell.value = { formula: `SUM(C${startRowNum}:C${currentRowNum - 1})` };
      dtCell.font = { name: 'Segoe UI', size: 10, bold: true };
      dtCell.alignment = { vertical: 'middle', horizontal: 'right' };
      dtCell.numFmt = '#,##0.00';
      dtCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      dtCell.border = { top: { style: 'thin', color: { argb: 'FF1F4E78' } }, bottom: { style: 'double', color: { argb: 'FF1F4E78' } } };
    }
  );

  await sendExcelWorkbook(res, workbook, `kpi_${date || month || 'all'}.xlsx`);
});

// GET /api/export/users
router.get('/users', authenticateToken, requireMinRole('supervisor'), async (req, res) => {
  const users = db.prepare(`
    SELECT id, username, role, full_name, 
    CASE is_active WHEN 1 THEN 'Active' ELSE 'Inactive' END as status, created_at
    FROM users ORDER BY role, full_name
  `).all();

  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('User Accounts');

  const columnsInfo = [
    { header: 'User ID', key: 'id', width: 10, align: 'center' },
    { header: 'Username', key: 'username', width: 15 },
    { header: 'Full Name', key: 'full_name', width: 22 },
    { header: 'System Role', key: 'role', width: 15, align: 'center', formatter: val => String(val).toUpperCase() },
    { header: 'Account Status', key: 'status', width: 14, align: 'center' },
    { header: 'Creation Date', key: 'created_at', width: 18, align: 'center' }
  ];

  buildStyledSheet(
    worksheet,
    'AgroSync User Accounts Register',
    'Full register of all operator, pilot, supervisor and coordinator profiles.',
    columnsInfo,
    users
  );

  await sendExcelWorkbook(res, workbook, 'users.xlsx');
});

module.exports = router;
