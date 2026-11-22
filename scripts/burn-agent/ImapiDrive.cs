// IMAPI2 access for the MNH burn agent. Compiled at start-up by Windows PowerShell's
// Add-Type (C# 5, .NET Framework): no installation, no third-party code.
//
// IMAPI2 is the CD/DVD burning API built into Windows (Vista and later). Objects are
// late-bound through IDispatch (Type.InvokeMember) so no interop assembly is needed.
// Writing runs on its own MTA thread; progress arrives through the
// DDiscFormat2DataEvents.Update connection point and is exposed as plain properties
// the PowerShell loop reads every second.
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Threading;

namespace MnhBurnAgent
{
    /// <summary>Event interface of MsftDiscFormat2Data (imapi2.h DIID_DDiscFormat2DataEvents).</summary>
    [ComImport]
    [Guid("2735413C-7F64-5B0F-8F00-5D77AFBE261E")]
    [InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
    public interface DDiscFormat2DataEvents
    {
        [DispId(0x200)]
        void Update([In, MarshalAs(UnmanagedType.IDispatch)] object sender,
                    [In, MarshalAs(UnmanagedType.IDispatch)] object progress);
    }

    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.None)]
    public sealed class WriteEventSink : DDiscFormat2DataEvents
    {
        private readonly ImapiDrive owner;

        public WriteEventSink(ImapiDrive owner) { this.owner = owner; }

        public void Update(object sender, object progress) { owner.OnUpdate(progress); }
    }

    /// <summary>What is in the drive.</summary>
    public sealed class MediaInfo
    {
        public bool Present;
        public bool Blank;
        public long FreeBytes;
        public string Type;
    }

    public sealed class ImapiDrive
    {
        private const int SectorBytes = 2048;
        private const int FsIso9660 = 1;
        private const int FsJoliet = 2;
        private const int ActionWritingData = 4;
        private const int ActionFinalization = 5;
        private const int ActionCompleted = 6;

        private static readonly string[] MediaTypes = {
            "unknown disc", "CD-ROM", "CD-R", "CD-RW", "DVD-ROM", "DVD-RAM", "DVD+R", "DVD+RW",
            "DVD+R DL", "DVD-R", "DVD-RW", "DVD-R DL", "disk", "DVD+RW DL", "HD DVD-ROM", "HD DVD-R",
            "HD DVD-RAM", "BD-ROM", "BD-R", "BD-RE" };

        private readonly string recorderId;
        private readonly object sync = new object();
        private Thread writer;
        private object activeFormat;
        private volatile bool cancelRequested;

        // Read by PowerShell while a write runs.
        public volatile bool Writing;
        public volatile bool Finished;
        public volatile bool Cancelled;
        public string Error;
        public string Action = "";
        private double fraction;
        public double Fraction { get { lock (sync) { return fraction; } } }

        public string Name { get; private set; }

        private ImapiDrive(string recorderId, string name)
        {
            this.recorderId = recorderId;
            Name = name;
        }

        /// <summary>Recorders Windows knows about, in IMAPI order; empty when the PC has none.</summary>
        public static ImapiDrive[] List()
        {
            object master = Create("IMAPI2.MsftDiscMaster2");
            int count = (int)Get(master, "Count");
            ImapiDrive[] drives = new ImapiDrive[count];
            for (int i = 0; i < count; i++)
            {
                string id = (string)Get(master, "Item", i);
                object rec = Recorder(id);
                string name = (((string)Get(rec, "VendorId")) ?? "").Trim() + " " + (((string)Get(rec, "ProductId")) ?? "").Trim();
                drives[i] = new ImapiDrive(id, name.Trim());
            }
            return drives;
        }

        /// <summary>Disc state. A missing or unwritable disc reads as not present.</summary>
        public MediaInfo Probe()
        {
            object rec = Recorder(recorderId);
            object format = Create("IMAPI2.MsftDiscFormat2Data");
            MediaInfo info = new MediaInfo();
            if (!(bool)Call(format, "IsRecorderSupported", rec) || !(bool)Call(format, "IsCurrentMediaSupported", rec))
            {
                return info;
            }
            Set(format, "Recorder", rec);
            int type = (int)Get(format, "CurrentPhysicalMediaType");
            info.Present = true;
            info.Type = type >= 0 && type < MediaTypes.Length ? MediaTypes[type] : "disc";
            info.Blank = (bool)Get(format, "MediaHeuristicallyBlank");
            info.FreeBytes = info.Blank ? (long)(int)Get(format, "FreeSectorsOnMedia") * SectorBytes : 0;
            return info;
        }

        /// <summary>Starts writing <paramref name="folder"/> as a closed ISO 9660 + Joliet disc.</summary>
        public void StartWrite(string folder, string volumeLabel)
        {
            lock (sync)
            {
                if (Writing) throw new InvalidOperationException("A write is already running.");
                Writing = true;
                Finished = false;
                Cancelled = false;
                cancelRequested = false;
                Error = null;
                fraction = 0;
                Action = "starting";
            }
            writer = new Thread(() => WriteCore(folder, volumeLabel));
            writer.SetApartmentState(ApartmentState.MTA);
            writer.IsBackground = true;
            writer.Name = "imapi-write";
            writer.Start();
        }

        /// <summary>Asks IMAPI to stop. The disc is unusable afterwards.</summary>
        public void Cancel()
        {
            cancelRequested = true;
            object f = activeFormat;
            if (f != null)
            {
                try { Call(f, "CancelWrite"); } catch (Exception) { /* already finishing */ }
            }
        }

        /// <summary>Drive letter path (e.g. "E:\") of the mounted disc, or null.</summary>
        public string VolumePath()
        {
            object[] paths = Get(Recorder(recorderId), "VolumePathNames") as object[];
            return paths != null && paths.Length > 0 ? paths[0] as string : null;
        }

        public void Eject()
        {
            try { Call(Recorder(recorderId), "EjectMedia"); } catch (Exception) { /* tray may be locked */ }
        }

        internal void OnUpdate(object progress)
        {
            try
            {
                int action = (int)Get(progress, "CurrentAction");
                double f = -1;
                if (action == ActionWritingData)
                {
                    long start = (int)Get(progress, "StartLba");
                    long count = (int)Get(progress, "SectorCount");
                    long last = (int)Get(progress, "LastWrittenLba");
                    if (count > 0) f = 0.95 * Math.Max(0, Math.Min(1, (double)(last - start) / count));
                    Action = "writing";
                }
                else if (action == ActionFinalization)
                {
                    f = 0.97;
                    Action = "closing disc";
                }
                else if (action == ActionCompleted)
                {
                    f = 1;
                    Action = "completed";
                }
                if (f >= 0)
                {
                    lock (sync) { if (f > fraction) fraction = f; }
                }
            }
            catch (Exception)
            {
                // a progress event must never break the write
            }
        }

        private void WriteCore(string folder, string volumeLabel)
        {
            IConnectionPoint point = null;
            int cookie = 0;
            try
            {
                object rec = Recorder(recorderId);
                object format = Create("IMAPI2.MsftDiscFormat2Data");
                Set(format, "Recorder", rec);
                Set(format, "ClientName", "MNH Burn Agent");
                Set(format, "ForceMediaToBeClosed", true);

                object image = Create("IMAPI2FS.MsftFileSystemImage");
                Call(image, "ChooseImageDefaults", rec);
                Set(image, "FileSystemsToCreate", FsIso9660 | FsJoliet);
                Set(image, "VolumeName", volumeLabel);
                Call(Get(image, "Root"), "AddTree", folder, false);
                object stream = Get(Call(image, "CreateResultImage"), "ImageStream");

                Guid events = typeof(DDiscFormat2DataEvents).GUID;
                ((IConnectionPointContainer)format).FindConnectionPoint(ref events, out point);
                point.Advise(new WriteEventSink(this), out cookie);

                activeFormat = format;
                if (cancelRequested) throw new OperationCanceledException();
                Call(format, "Write", stream);
                lock (sync) { fraction = 1; }
            }
            catch (Exception e)
            {
                if (cancelRequested)
                {
                    Cancelled = true;
                }
                else
                {
                    Exception inner = e is TargetInvocationException && e.InnerException != null ? e.InnerException : e;
                    COMException com = inner as COMException;
                    Error = com != null
                        ? string.Format("IMAPI2 error 0x{0:X8}: {1}", com.ErrorCode, com.Message.Trim())
                        : inner.Message;
                }
            }
            finally
            {
                if (point != null && cookie != 0)
                {
                    try { point.Unadvise(cookie); } catch (Exception) { /* ignore */ }
                }
                activeFormat = null;
                Finished = true;
                Writing = false;
            }
        }

        private static object Recorder(string id)
        {
            object rec = Create("IMAPI2.MsftDiscRecorder2");
            Call(rec, "InitializeDiscRecorder", id);
            return rec;
        }

        private static object Create(string progId)
        {
            Type t = Type.GetTypeFromProgID(progId, true);
            return Activator.CreateInstance(t);
        }

        private static object Get(object o, string name, params object[] args)
        {
            return o.GetType().InvokeMember(name, BindingFlags.GetProperty, null, o, args);
        }

        private static void Set(object o, string name, object value)
        {
            o.GetType().InvokeMember(name, BindingFlags.SetProperty, null, o, new[] { value });
        }

        private static object Call(object o, string name, params object[] args)
        {
            return o.GetType().InvokeMember(name, BindingFlags.InvokeMethod, null, o, args);
        }
    }
}
