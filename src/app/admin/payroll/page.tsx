"use client";

import MovedToHumanSoftNotice from "@/components/MovedToHumanSoftNotice";

export default function DisabledAdminLegacyPayrollPage() {
    return (
        <MovedToHumanSoftNotice
            isAdmin
            moduleTitle="ระบบคำนวณเงินเดือน & OT รูปแบบเดิม"
            description="การคำนวณเงินเดือน ภาษี ประกันสังคม ค่าล่วงเวลา และการออกสลิปเงินเดือน ย้ายไปดำเนินการบนระบบ HumanSoft แล้ว ทั้งนี้ยังสามารถดึงรายงานสรุปโครงสร้างเงินเดือนรายเดือนเป็นไฟล์ Excel จาก HumanSoft API ได้ที่ปุ่มด้านล่าง"
        />
    );
}
