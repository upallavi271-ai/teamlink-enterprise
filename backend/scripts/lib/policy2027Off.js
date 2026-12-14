// For tests of the OLD leave and salary rules: switches the leave policy of 16 Dec 2026 (utils/policy2027.js) off in the practice
// database; call the returned function to put the setting back. That policy has its own test (leave-policy-2027-test.js).
module.exports = async function policy2027Off(prisma) {
  const KEY = 'leave.policy2027';
  const before = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const value = JSON.stringify({ enabled: false });
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return async () => {
    if (before) await prisma.appSetting.update({ where: { key: KEY }, data: { value: before.value } });
    else await prisma.appSetting.deleteMany({ where: { key: KEY } });
  };
};
