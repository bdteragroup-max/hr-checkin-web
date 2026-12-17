"use client";

import MovedToHumanSoftNotice from "@/components/MovedToHumanSoftNotice";

export default function DisabledRegularCheckinPage() {
    return (
        <MovedToHumanSoftNotice
            moduleTitle="ระบบเช็คอินเข้า-ออกงานปกติ"
            description="กรุณาลงเวลาเข้า-ออกงานปกติผ่านแอปพลิเคชัน HumanSoft โดยระบบจะซิงค์สถิติเวลาเข้างานและคำนวณเหรียญรางวัลเข้าสู่ระบบเว็บให้อัตโนมัติ (สำหรับการเช็คอินหน้างานโครงการหรือนอกสถานที่ สามารถเลือกจากเมนูด้านล่างได้ตามปกติ)"
        />
    );
}
