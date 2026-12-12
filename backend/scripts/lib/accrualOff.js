// For tests of OTHER leave rules: they apply for dates in the coming leave year, where "one Casual a month" leaves only one day.
// Switches the monthly-earned rule off in the practice database; call the returned function to put the setting back.
module.exports = async function accrualOff(prisma) {
  const KEY = 'leave.accrual';
  const before = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const value = JSON.stringify({ enabled: false });
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return async () => {
    if (before) await prisma.appSetting.update({ where: { key: KEY }, data: { value: before.value } });
    else await prisma.appSetting.deleteMany({ where: { key: KEY } });
  };
};
