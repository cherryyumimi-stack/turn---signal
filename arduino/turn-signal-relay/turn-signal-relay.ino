// 真實方向燈：聽投影頁的指令，讓繼電器跟著線喀喀響
//
// 接線（2 路繼電器模組，跳帽放在 High）：
//   DC+ → 5V　DC- → GND　IN1 → 腳位 7　IN2 → 腳位 8
//
// 投影頁（draw-display.html → 控制面板 → 連接 Arduino）傳來的字元：
//   A／a＝第 1 路吸合／放開　B／b＝第 2 路吸合／放開
//
// 保險：吸合超過 1.5 秒都沒收到放開（例如網頁關掉、USB 被拔），就自己放開。

const int RELAY_PINS[2] = {7, 8};
const unsigned long MAX_ON_MS = 1500;

unsigned long onSince[2] = {0, 0};
bool isOn[2] = {false, false};

void setRelay(int ch, bool on) {
  digitalWrite(RELAY_PINS[ch], on ? HIGH : LOW);
  isOn[ch] = on;
  if (on) onSince[ch] = millis();
}

void setup() {
  for (int ch = 0; ch < 2; ch++) {
    pinMode(RELAY_PINS[ch], OUTPUT);
    setRelay(ch, false);
  }
  Serial.begin(115200);
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == 'A') setRelay(0, true);
    else if (c == 'a') setRelay(0, false);
    else if (c == 'B') setRelay(1, true);
    else if (c == 'b') setRelay(1, false);
  }
  for (int ch = 0; ch < 2; ch++) {
    if (isOn[ch] && millis() - onSince[ch] > MAX_ON_MS) setRelay(ch, false);
  }
}
