Meshy keeps you in touch when phones and the internet are down, with a MeshCore two-way
radio (a transceiver). **It does not reach 911 or any emergency service.**

**You need** a computer with 64-bit Windows 10 or 11, or Linux, and a radio with MeshCore's *companion*
firmware. In Meshy, set it to the same region as the people you want to reach.

## Windows

1. Download **Meshy-Setup.exe** below, and open it.
2. Windows warns, because Meshy is not signed and it doesn't know it. Choose *More info*, then
   *Run anyway*. Only do this with a file from this page.
3. Press *Next*, then *Install*. It needs no administrator.
4. Windows asks for permission once, so that phones at home can use Meshy. Choose **Yes**.
5. Meshy opens in your browser and helps you with the rest. Later, use its icon.

**Did Windows refuse?** Some computers only allow programs that Microsoft knows. Leave that protection on.
Use another computer, or the MeshCore app on a phone.

**Without an installer,** or if you have the ZIP already: download **Meshy-Windows.zip**. Right-click it, choose
**Properties**, tick **Unblock** and press **OK**, before anything else. Then right-click it again, choose
**Extract All**, and pick a folder that will stay. Open that and double-click **start.bat**. It is the same Meshy.
If you have one from the ZIP, keep it and use *Update now*: the installer would add a second one, without your messages.

## Linux and Raspberry Pi

For Debian, Ubuntu, Mint and Raspberry Pi OS, with 64 bits. Not for 32-bit systems. Download
**Meshy-Linux-x86_64.tar.gz** for a PC, or **Meshy-Linux-arm64.tar.gz** for a Raspberry Pi. In a terminal, in the
folder that has the file:

    tar xzf Meshy-Linux-*.tar.gz
    cd Meshy
    ./install.sh

It asks for your password once, and then shows the address and the access code. From then on Meshy starts with the
computer, also without a screen. `./install.sh --remove` undoes that and keeps your messages. To start it only
now and then, use `./start.sh --open` instead.

- **The radio** is easiest on a USB cable, with MeshCore's *Companion USB* firmware. For Bluetooth, pair it in the
  computer's own settings first.
- **The computer itself makes no sound** on Linux, when somebody plays one with a message. A phone or screen with Meshy open does.
- **A laptop goes to sleep** when you close it, and then hears nothing. Change that in its settings.

## After that

It needs no internet. A simple map of the whole world comes with it. For one with streets, go to *Settings*,
*Your area and maps* while online.

**A newer version:** *Settings*, *New versions*, *Update now*. Your messages and settings stay.

**Passing it on:** give people this page or the file, never your own Meshy folder. That one holds
your messages and your access code.
