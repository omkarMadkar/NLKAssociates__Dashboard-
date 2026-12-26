const TSRInitiation = require("../models/TSRInitiation");
const MasterDB = require("../models/MasterDB");

// All numbers here come straight from the DB — no mock/demo data.
// TSRInitiation is the live workflow (Application ID, Applicant, Bank,
// Transaction Type, uploaded documents), MasterDB is the bulk-uploaded
// reference sheet. Nothing here references the old Case/Client/Property
// models — those were never wired up in this codebase.
const getDashboardStats = async (req, res) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const [
      totalTSR,
      addedToday,
      addedThisWeek,
      byBank,
      byMonth,
      docsAgg,
      distinctBanks,
      totalMasterRecords,
      recentRecords,
    ] = await Promise.all([
      TSRInitiation.countDocuments(),
      TSRInitiation.countDocuments({ createdAt: { $gte: startOfToday } }),
      TSRInitiation.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),

      // Group by bank (skip blank/unset banks)
      TSRInitiation.aggregate([
        { $match: { bank: { $nin: ["", null] } } },
        { $group: { _id: "$bank", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),

      // Records created per month. Months follow Indian time, so an entry made
      // just after midnight on the 1st is not counted in the previous month.
      TSRInitiation.aggregate([
        { $match: { createdAt: { $type: "date" } } },
        {
          $group: {
            _id: {
              year: { $year: { date: "$createdAt", timezone: "Asia/Kolkata" } },
              month: { $month: { date: "$createdAt", timezone: "Asia/Kolkata" } },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),

      // Total uploaded documents across every record
      TSRInitiation.aggregate([
        {
          $project: { fileCount: { $size: { $ifNull: ["$bulkFiles", []] } } },
        },
        { $group: { _id: null, total: { $sum: "$fileCount" } } },
      ]),

      TSRInitiation.distinct("bank", { bank: { $nin: ["", null] } }),
      MasterDB.countDocuments(),

      TSRInitiation.find()
        .sort({ createdAt: -1 })
        .limit(6)
        .select("appId applicant bank transactionType refNo createdAt"),
    ]);

    res.json({
      success: true,
      stats: {
        totalTSR,
        addedToday,
        addedThisWeek,
        totalDocuments: docsAgg[0]?.total || 0,
        activeBanks: distinctBanks.length,
        totalMasterRecords,
      },
      bankStats: byBank, // [{ _id: 'ICICI Bank', count: 4 }, ...]
      monthlyStats: byMonth.map(({ _id, count }) => ({ ..._id, count })), // [{ year: 2026, month: 1, count: 20 }, ...]
      recentRecords,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDashboardStats };