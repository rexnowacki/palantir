#import <Cocoa/Cocoa.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#import "Bell.h"
#import "MacSettings.h"
#import "Export.h"
#import "Spotify.h"

static NSString *FormatCountdownMs(double ms) {
    long long seconds = (long long)ceil(MAX(0.0, ms) / 1000.0);
    long long mins = seconds / 60;
    long long secs = seconds % 60;
    return [NSString stringWithFormat:@"%02lld:%02lld", mins, secs];
}

@interface Palantir : NSObject <NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(strong) NSWindow *timerWindow;
@property(strong) WKWebView *timerWebView;
@property(strong) NSWindow *miniWindow;
@property(strong) NSURL *page;
@property(strong) NSStatusItem *statusItem;
@property(strong) NSPopover *popover;
@property(strong) NSTextField *clockLabel;
@property(strong) NSTextField *taskLabel;
@property(strong) NSTextField *cycleLabel;
@property(strong) NSProgressIndicator *cycle;
@property(strong) NSButton *statusToggle;
@property(strong) NSButton *statusMini;
@property(strong) NativeBell *bell;
@property(copy) NSDictionary *statusPayload;
@property(strong) NSTimer *deadlineTimer;
@property(strong) NSTimer *statusTickTimer;
@property(copy) NSString *timerStatus;
@property(copy) NSString *timerModeLabel;
@property(copy) NSString *timerTask;
@property(assign) double timerEndMs;
@property(assign) double timerRemainingMs;
@property(assign) BOOL reconciledDeadline;
@end

@implementation Palantir

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.timerStatus = @"ready";
    self.timerModeLabel = @"Focus";
    self.timerTask = @"";

    [self setupMainMenu];
    [self setupStatusItem];

    self.page = [NSBundle.mainBundle URLForResource:@"index" withExtension:@"html" subdirectory:@"site"];
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    [configuration.userContentController addScriptMessageHandlerWithReply:[[Spotify alloc] initWithPage:self.page]
        contentWorld:WKContentWorld.pageWorld name:@"palantirSpotify"];
    [configuration.userContentController addScriptMessageHandlerWithReply:[[ChronicleExport alloc] initWithPage:self.page]
        contentWorld:WKContentWorld.pageWorld name:@"palantirExport"];
    __weak typeof(self) weakSelf = self;
    MacSettings *settings = [[MacSettings alloc] initWithPage:self.page command:^(NSString *action) {
        if ([action isEqual:@"show"]) [weakSelf showMainWindow:nil];
        else if ([action isEqual:@"mini"]) [weakSelf menuToggleMini:nil];
        else [weakSelf sendCommand:action];
    }];
    [configuration.userContentController addScriptMessageHandlerWithReply:settings
        contentWorld:WKContentWorld.pageWorld name:@"palantirMac"];
    self.bell = [[NativeBell alloc] initWithPage:self.page];
    [configuration.userContentController addScriptMessageHandlerWithReply:self.bell
        contentWorld:WKContentWorld.pageWorld name:@"palantirBell"];
    [configuration.userContentController addScriptMessageHandler:self
        contentWorld:WKContentWorld.pageWorld name:@"palantirStatus"];

    WKWebView *timer = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
    self.timerWebView = timer;
    self.timerWindow = [self windowForView:timer mini:NO];
    [timer loadFileURL:self.page allowingReadAccessToURL:self.page.URLByDeletingLastPathComponent];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(didWake:)
        name:NSWorkspaceDidWakeNotification object:nil];
    if (![MacSettings menuOnly]) [self showMainWindow:nil];
}

- (void)setupMainMenu {
    NSMenu *bar = [[NSMenu alloc] init];

    NSMenuItem *appItem = [bar addItemWithTitle:@"palantir" action:nil keyEquivalent:@""];
    appItem.submenu = [[NSMenu alloc] initWithTitle:@"palantir"];
    [appItem.submenu addItemWithTitle:@"About palantir" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [appItem.submenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *settingsItem = [appItem.submenu addItemWithTitle:@"Settings…" action:@selector(menuOpenSettings:) keyEquivalent:@","];
    settingsItem.target = self;
    NSMenuItem *chronicleItem = [appItem.submenu addItemWithTitle:@"The Chronicle" action:@selector(menuOpenChronicle:) keyEquivalent:@"l"];
    chronicleItem.target = self;
    [appItem.submenu addItem:[NSMenuItem separatorItem]];
    [appItem.submenu addItemWithTitle:@"Hide palantir" action:@selector(hide:) keyEquivalent:@"h"];
    [appItem.submenu addItemWithTitle:@"Quit palantir" action:@selector(terminate:) keyEquivalent:@"q"];

    NSMenuItem *timerMenu = [bar addItemWithTitle:@"Timer" action:nil keyEquivalent:@""];
    timerMenu.submenu = [[NSMenu alloc] initWithTitle:@"Timer"];
    NSMenuItem *toggleItem = [timerMenu.submenu addItemWithTitle:@"Start / Pause" action:@selector(menuToggleTimer:) keyEquivalent:@"p"];
    toggleItem.target = self;
    NSMenuItem *resetItem = [timerMenu.submenu addItemWithTitle:@"Reset Timer" action:@selector(menuResetTimer:) keyEquivalent:@"R"];
    resetItem.target = self;
    [timerMenu.submenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *focusItem = [timerMenu.submenu addItemWithTitle:@"Focus" action:@selector(menuModeFocus:) keyEquivalent:@"1"];
    focusItem.target = self;
    NSMenuItem *shortItem = [timerMenu.submenu addItemWithTitle:@"Short Break" action:@selector(menuModeShort:) keyEquivalent:@"2"];
    shortItem.target = self;
    NSMenuItem *longItem = [timerMenu.submenu addItemWithTitle:@"Long Break" action:@selector(menuModeLong:) keyEquivalent:@"3"];
    longItem.target = self;
    [timerMenu.submenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *miniItem = [timerMenu.submenu addItemWithTitle:@"Toggle Mini-Player" action:@selector(menuToggleMini:) keyEquivalent:@"M"];
    miniItem.target = self;

    NSMenuItem *edit = [bar addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    edit.submenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [edit.submenu addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit.submenu addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit.submenu addItem:[NSMenuItem separatorItem]];
    [edit.submenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit.submenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit.submenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit.submenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];

    NSMenuItem *windows = [bar addItemWithTitle:@"Window" action:nil keyEquivalent:@""];
    windows.submenu = [[NSMenu alloc] initWithTitle:@"Window"];
    NSMenuItem *showItem = [windows.submenu addItemWithTitle:@"Show palantir" action:@selector(showMainWindow:) keyEquivalent:@""];
    showItem.target = self;
    [windows.submenu addItem:[NSMenuItem separatorItem]];
    [windows.submenu addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [windows.submenu addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];

    NSApp.mainMenu = bar;
    NSApp.windowsMenu = windows.submenu;
}

- (void)setupStatusItem {
    self.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    NSStatusBarButton *button = self.statusItem.button;
    NSImage *icon = [NSImage imageWithSystemSymbolName:@"circle.circle" accessibilityDescription:@"palantir"];
    icon.template = YES;
    button.image = icon;
    button.imagePosition = NSImageLeft;

    button.target = self;
    button.action = @selector(togglePopover:);
    self.popover = [[NSPopover alloc] init];
    self.popover.behavior = NSPopoverBehaviorTransient;
    NSViewController *controller = [[NSViewController alloc] init];
    NSView *view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 316, 258)];
    controller.view = view;
    self.popover.contentViewController = controller;

    NSImageView *orb = [[NSImageView alloc] initWithFrame:NSMakeRect(14, 168, 78, 78)];
    NSURL *url = [NSBundle.mainBundle URLForResource:@"orb" withExtension:@"webp" subdirectory:@"site/media"];
    if (url) orb.image = [[NSImage alloc] initWithContentsOfURL:url];
    orb.imageScaling = NSImageScaleProportionallyUpOrDown;
    [view addSubview:orb];
    self.clockLabel = [NSTextField labelWithString:@""];
    self.clockLabel.frame = NSMakeRect(104, 175, 202, 48);
    self.clockLabel.font = [NSFont monospacedDigitSystemFontOfSize:38 weight:NSFontWeightMedium];
    [view addSubview:self.clockLabel];
    self.cycleLabel = [NSTextField labelWithString:@""];
    self.cycleLabel.frame = NSMakeRect(105, 223, 200, 18);
    self.cycleLabel.textColor = NSColor.secondaryLabelColor;
    [view addSubview:self.cycleLabel];
    self.cycle = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(107, 163, 188, 12)];
    self.cycle.indeterminate = NO;
    self.cycle.controlSize = NSControlSizeSmall;
    [self.cycle setAccessibilityLabel:@"Completed focus sessions"];
    [view addSubview:self.cycle];
    self.taskLabel = [NSTextField labelWithString:@""];
    self.taskLabel.frame = NSMakeRect(18, 133, 280, 21);
    self.taskLabel.alignment = NSTextAlignmentCenter;
    self.taskLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [view addSubview:self.taskLabel];

    self.statusToggle = [self addButton:@"Start" action:@selector(menuToggleTimer:) x:16 y:94 width:180];
    self.statusToggle.bezelColor = NSColor.controlAccentColor;
    [self addButton:@"Reset" action:@selector(menuResetTimer:) x:200 y:94 width:100];
    [self addButton:@"Show timer" action:@selector(showMainWindow:) x:16 y:56 width:136];
    self.statusMini = [self addButton:@"Mini-player" action:@selector(menuToggleMini:) x:156 y:56 width:144];
    [self addButton:@"Chronicle" action:@selector(menuOpenChronicle:) x:16 y:15 width:106];
    [self addButton:@"Settings" action:@selector(menuOpenSettings:) x:126 y:15 width:98];
    NSButton *quit = [self addButton:@"Quit" action:@selector(terminate:) x:228 y:15 width:72];
    quit.target = NSApp;
    [self refreshStatusDisplay];
}

- (NSButton *)addButton:(NSString *)title action:(SEL)action x:(CGFloat)x y:(CGFloat)y width:(CGFloat)width {
    NSButton *button = [NSButton buttonWithTitle:title target:self action:action];
    button.frame = NSMakeRect(x, y, width, 32);
    [self.popover.contentViewController.view addSubview:button];
    return button;
}

- (void)togglePopover:(id)sender {
    if (self.popover.shown) { [self.popover close]; return; }
    [self refreshStatusDisplay];
    NSStatusBarButton *button = self.statusItem.button;
    [self.popover showRelativeToRect:button.bounds ofView:button preferredEdge:NSRectEdgeMinY];
}

- (void)didWake:(NSNotification *)notification {
    [self refreshStatusDisplay];
    [self scheduleDeadline];
}

- (void)scheduleDeadline {
    [self.deadlineTimer invalidate];
    self.deadlineTimer = nil;
    if (![self.timerStatus isEqual:@"running"] || self.reconciledDeadline) return;
    NSDate *deadline = [NSDate dateWithTimeIntervalSince1970:self.timerEndMs / 1000.0];
    __weak typeof(self) weakSelf = self;
    self.deadlineTimer = [[NSTimer alloc] initWithFireDate:deadline interval:0 repeats:NO block:^(NSTimer *timer) {
        [weakSelf refreshStatusDisplay];
    }];
    [NSRunLoop.mainRunLoop addTimer:self.deadlineTimer forMode:NSRunLoopCommonModes];
}

- (void)refreshStatusDisplay {
    NSStatusBarButton *button = self.statusItem.button;
    BOOL running = [self.timerStatus isEqualToString:@"running"];
    BOOL paused = [self.timerStatus isEqualToString:@"paused"];

    double leftMs = self.timerRemainingMs;
    if (running) {
        double nowMs = [NSDate date].timeIntervalSince1970 * 1000.0;
        leftMs = MAX(0.0, self.timerEndMs - nowMs);
        if (nowMs >= self.timerEndMs && !self.reconciledDeadline) {
            self.reconciledDeadline = YES;
            // Share the same deduplication gate with both WebKit windows.
            if (nowMs - self.timerEndMs < 15000) [self.bell ring:self.statusPayload];
            [self sendCommand:@"reconcile"];
        }
    }

    NSString *clockText = FormatCountdownMs(leftMs);
    if (running || paused) {
        NSFont *font = [NSFont monospacedDigitSystemFontOfSize:13.0 weight:running ? NSFontWeightMedium : NSFontWeightRegular];
        NSColor *color = running ? NSColor.labelColor : NSColor.secondaryLabelColor;
        NSString *title = [NSString stringWithFormat:@" %@", clockText];
        button.attributedTitle = [[NSAttributedString alloc] initWithString:title
            attributes:@{NSFontAttributeName: font, NSForegroundColorAttributeName: color}];
    } else {
        button.attributedTitle = [[NSAttributedString alloc] initWithString:@""];
    }

    NSString *modeLabel = self.timerModeLabel.length ? self.timerModeLabel : @"Focus";
    self.clockLabel.stringValue = clockText;
    NSInteger completed = [self.statusPayload[@"completed"] integerValue];
    NSInteger total = MAX(1, [self.statusPayload[@"interval"] integerValue]);
    self.cycleLabel.stringValue = [NSString stringWithFormat:@"%@ · %ld/%ld complete", modeLabel, (long)completed, (long)total];
    self.cycle.maxValue = total;
    self.cycle.doubleValue = completed;
    self.taskLabel.stringValue = self.timerTask.length ? self.timerTask : (running ? @"In progress" : paused ? @"Paused" : @"Ready");
    self.taskLabel.toolTip = self.timerTask;
    self.statusToggle.title = running ? @"Pause" : paused ? @"Resume" : [@"Start " stringByAppendingString:modeLabel];
    self.statusMini.title = self.miniWindow ? @"Close mini-player" : @"Open mini-player";
}

- (void)syncStatusTimer {
    BOOL running = [self.timerStatus isEqualToString:@"running"];
    if (running && !self.statusTickTimer) {
        __weak typeof(self) weakSelf = self;
        self.statusTickTimer = [NSTimer timerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
            [weakSelf refreshStatusDisplay];
        }];
        [NSRunLoop.mainRunLoop addTimer:self.statusTickTimer forMode:NSRunLoopCommonModes];
    } else if (!running && self.statusTickTimer) {
        [self.statusTickTimer invalidate];
        self.statusTickTimer = nil;
    }
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"palantirStatus"]) return;
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || ![self isTimerURL:url] || ![message.body isKindOfClass:NSDictionary.class]) return;

    NSDictionary *payload = message.body;
    NSString *status = [payload[@"status"] isKindOfClass:NSString.class] ? payload[@"status"] : @"ready";
    NSString *label = [payload[@"label"] isKindOfClass:NSString.class] ? payload[@"label"] : @"Focus";
    NSString *task = [payload[@"task"] isKindOfClass:NSString.class] ? payload[@"task"] : @"";
    double endMs = [payload[@"end"] isKindOfClass:NSNumber.class] ? [payload[@"end"] doubleValue] : 0.0;
    double remMs = [payload[@"remaining"] isKindOfClass:NSNumber.class] ? [payload[@"remaining"] doubleValue] : 0.0;

    self.statusPayload = payload;
    BOOL changed = endMs != self.timerEndMs || ![status isEqual:self.timerStatus];
    if (changed) {
        self.reconciledDeadline = NO;
    }
    self.timerStatus = status;
    self.timerModeLabel = label;
    self.timerTask = task;
    self.timerEndMs = endMs;
    self.timerRemainingMs = remMs;

    if (changed) [self scheduleDeadline];
    [self syncStatusTimer];
    [self refreshStatusDisplay];
}

- (void)sendCommand:(NSString *)command {
    if (!self.timerWebView || !command.length) return;
    NSData *json = [NSJSONSerialization dataWithJSONObject:@[command] options:0 error:nil];
    if (!json) return;
    NSString *encoded = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"window.__palantirCommand && window.__palantirCommand((%@)[0]);", encoded];
    [self.timerWebView evaluateJavaScript:js completionHandler:nil];
}

- (void)showMainWindow:(id)sender {
    [self.popover close];
    [self.timerWindow makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (void)menuToggleTimer:(id)sender { [self sendCommand:@"toggle"]; }
- (void)menuResetTimer:(id)sender { [self sendCommand:@"reset"]; }
- (void)menuModeFocus:(id)sender { [self sendCommand:@"mode:focus"]; }
- (void)menuModeShort:(id)sender { [self sendCommand:@"mode:short"]; }
- (void)menuModeLong:(id)sender { [self sendCommand:@"mode:long"]; }

- (void)menuOpenSettings:(id)sender {
    [self showMainWindow:nil];
    [self sendCommand:@"settings"];
}

- (void)menuOpenChronicle:(id)sender {
    [self showMainWindow:nil];
    [self sendCommand:@"chronicle"];
}

- (void)menuToggleMini:(id)sender {
    [self.popover close];
    if (self.miniWindow) {
        [self.miniWindow close];
    } else {
        [self sendCommand:@"mini"];
    }
}

- (NSWindow *)windowForView:(WKWebView *)view mini:(BOOL)mini {
    NSRect rect = mini ? NSMakeRect(0, 0, 320, 320) : NSMakeRect(0, 0, 1040, 660);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:rect
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    window.title = mini ? @"palantir mini-player" : (version.length ? [NSString stringWithFormat:@"palantir v%@", version] : @"palantir");
    window.contentMinSize = mini ? NSMakeSize(260, 260) : NSMakeSize(360, 400);
    window.releasedWhenClosed = NO;
    window.delegate = self;
    view.UIDelegate = self;
    view.navigationDelegate = self;
    window.contentView = view;
    [window center];
    if (mini) {
        window.level = NSFloatingWindowLevel;
        window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
    }
    [window setFrameAutosaveName:mini ? @"PalantirMini" : @"PalantirTimer"];
    return window;
}

- (BOOL)isTimerURL:(NSURL *)url {
    return url.isFileURL && [url.URLByStandardizingPath.path isEqualToString:self.page.URLByStandardizingPath.path];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    BOOL allowed = [self isTimerURL:action.request.URL] || [action.request.URL.absoluteString isEqualToString:@"about:blank"];
    decisionHandler(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> * _Nullable))completionHandler {
    if (!frame.isMainFrame || ![self isTimerURL:frame.request.URL]) {
        completionHandler(nil);
        return;
    }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = parameters.allowsDirectories;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    panel.allowedContentTypes = @[UTTypeJSON];
    NSWindow *window = webView.window ?: self.timerWindow;
    if (window) {
        [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse result) {
            completionHandler(result == NSModalResponseOK ? panel.URLs : nil);
        }];
    } else {
        [panel beginWithCompletionHandler:^(NSModalResponse result) {
            completionHandler(result == NSModalResponseOK ? panel.URLs : nil);
        }];
    }
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (webView != self.timerWindow.contentView || ![self isTimerURL:action.request.URL]) return nil;
    if (self.miniWindow) {
        [self.miniWindow makeKeyAndOrderFront:nil];
        return nil;
    }
    WKWebView *mini = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
    self.miniWindow = [self windowForView:mini mini:YES];
    [self.miniWindow makeKeyAndOrderFront:nil];
    [self refreshStatusDisplay];
    return mini;
}

- (void)webViewDidClose:(WKWebView *)webView {
    if (webView == self.miniWindow.contentView) [self.miniWindow close];
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    if (sender == self.timerWindow) {
        // Hide the main window to the menu bar so a running watch stays alive.
        [sender orderOut:nil];
        return NO;
    }
    return YES;
}

- (void)windowWillClose:(NSNotification *)notification {
    if (notification.object == self.miniWindow) {
        // Detach the child page so its opener sees window.closed when reopened.
        self.miniWindow.contentView = nil;
        self.miniWindow = nil;
        [self refreshStatusDisplay];
    }
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    if (!flag) [self showMainWindow:nil];
    return YES;
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return NO; }

@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:[MacSettings menuOnly] ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular];
        __attribute__((objc_precise_lifetime)) Palantir *delegate = [[Palantir alloc] init];
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
