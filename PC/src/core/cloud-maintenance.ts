let active = false;
export const cloudMaintenanceActive = () => active;
export function beginCloudMaintenance() {
  if (active) throw Error("클라우드 데이터 정리가 진행 중입니다.");
  active = true;
  return () => { active = false; };
}
