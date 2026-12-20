import {
  Text,
  View,
  StatusBar,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  Modal,
} from "react-native";
import React, { useEffect, useState, useRef } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import SimpleIcons from "../components/icons/SimpleIcons";
import AsyncStorage from "../utils/AsyncStorage";
import colors from "../assets/Theme/colors";
import * as Animatable from "react-native-animatable";
import useRevenueCat from "../hooks/useRevenueCat";
import {
  getRecentGroupMessagesApi,
  sendGroupMessageApi,
  deleteGroupMessageApi,
  reportGroupMessageApi,
} from "../apis/GroupChatApi";
import socketService from "../services/socketService";
import { getBootstrapUrl } from "../apis/settings/bootstrapUrl";
import ChatInputModal from "../components/chat/ChatInputModal";

// Get backend URL from existing bootstrap configuration
const BACKEND_URL = getBootstrapUrl();

const GroupChatScreen = () => {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState("");
  const [currentUser, setCurrentUser] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const flatListRef = useRef(null);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [reportReason, setReportReason] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [isDemoUser, setIsDemoUser] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const [inputModalVisible, setInputModalVisible] = useState(false);
  const latestMessageTimestamp = useRef(null);
  const pendingNewMessages = useRef([]);
  const isAtBottomRef = useRef(true); // Track previous value to avoid unnecessary re-renders
  const currentUserIdRef = useRef(null); // Store userId in ref to avoid closure issues
  const { isProMember } = useRevenueCat();
  const navigation = useNavigation();

  useEffect(() => {
    initializeChat();

    // Cleanup on unmount
    return () => {
      console.log("🧹 GroupChat - Component unmounting, cleaning up");
      socketService.leaveGroupChat();
      socketService.offNewGroupMessage();
    };
  }, []);

  // Re-initialize when isProMember status changes
  useEffect(() => {
    if (isProMember !== undefined) {
      console.log("🔄 GroupChat - isProMember changed, re-initializing...");
      initializeChat();
    }
  }, [isProMember]);

  // Update currentUserIdRef whenever currentUser changes
  useEffect(() => {
    if (currentUser?.userId) {
      currentUserIdRef.current = currentUser.userId;
      console.log("✅ GroupChat - Updated currentUserIdRef:", currentUser.userId);
    }
  }, [currentUser]);

  // Socket.IO real-time connection with navigation listeners
  useEffect(() => {
    const connectSocket = async () => {
      // Only connect if not demo user and conditions are met
      if (!isDemoUser && !initializing && currentUser) {
        console.log("🔌 GroupChat - Connecting to Socket.IO...");

        const connected = await socketService.connect(BACKEND_URL);
        if (connected) {
          socketService.joinGroupChat();

          // Listen for real-time group messages
          socketService.onNewGroupMessage((newMessage) => {
            console.log("🔔 Received real-time group message:", newMessage);

            // Transform userId to match API format (handle both object and string)
            const messageUserId =
              typeof newMessage.userId === "object" && newMessage.userId !== null
                ? newMessage.userId._id ||
                  newMessage.userId.toString() ||
                  JSON.stringify(newMessage.userId).replace(/"/g, "")
                : String(newMessage.userId);
            const currentUserId = String(currentUserIdRef.current);
            const isCurrentUser = messageUserId === currentUserId;

            // Transform the message to match existing format
            const transformedMessage = {
              id: newMessage.id,
              text: newMessage.text,
              username: newMessage.username,
              date: newMessage.date,
              userId: newMessage.userId,
              isCurrentUser: isCurrentUser,
              isReported: newMessage.isReported || false,
            };

            // Debug log for ownership
            console.log("📝 Socket.IO Message ownership check:");
            console.log("  - Raw userId from socket:", newMessage.userId);
            console.log("  - Transformed messageUserId:", messageUserId);
            console.log("  - Current userId from ref:", currentUserId);
            console.log("  - currentUserIdRef.current:", currentUserIdRef.current);
            console.log("  - Are they equal?", messageUserId === currentUserId);
            console.log("  - Result isCurrentUser:", isCurrentUser);

            // Add message if user is at bottom
            if (isAtBottom) {
              setMessages((prev) => {
                // Check for duplicates
                const exists = prev.some(msg => msg.id === transformedMessage.id);
                if (!exists) {
                  // Update latest timestamp
                  latestMessageTimestamp.current = new Date(transformedMessage.date);
                  return [transformedMessage, ...prev];
                }
                return prev;
              });
            } else {
              // Store as pending if user scrolled up
              const exists = pendingNewMessages.current.some(msg => msg.id === transformedMessage.id);
              if (!exists) {
                pendingNewMessages.current = [transformedMessage, ...pendingNewMessages.current];
                setNewMessageCount(pendingNewMessages.current.length);
              }
            }
          });

          console.log("✅ GroupChat - Socket.IO connected and listening");
        }
      }
    };

    const disconnectSocket = () => {
      console.log("🔌 GroupChat - Disconnecting socket listeners");
      socketService.leaveGroupChat();
      socketService.offNewGroupMessage();
    };

    // Connect immediately if conditions are met
    connectSocket();

    // Add navigation listeners
    const focusUnsubscribe = navigation.addListener("focus", () => {
      console.log("🔄 GroupChat - Screen focused, reconnecting socket");
      fetchMessages(); // Fetch latest messages on focus
      connectSocket();
    });

    const blurUnsubscribe = navigation.addListener("blur", () => {
      console.log("🛑 GroupChat - Screen blurred, disconnecting socket");
      disconnectSocket();
    });

    // Add tab press listener to fetch when tapping already-active tab
    const tabPressUnsubscribe = navigation.addListener("tabPress", () => {
      console.log("🔄 GroupChat - Tab pressed, fetching messages");
      fetchMessages(); // Fetch immediately when tab is pressed
    });

    return () => {
      disconnectSocket();
      focusUnsubscribe();
      blurUnsubscribe();
      tabPressUnsubscribe();
    };
  }, [isDemoUser, initializing, currentUser, navigation, isAtBottom]);

  const initializeChat = async () => {
    console.log("🚀 GroupChat - Starting initializeChat");
    setInitializing(true);

    // Check if user is in demo mode (no token means demo user)
    const userToken = await AsyncStorage.getItem("userToken");
    console.log("🔍 GroupChat - userToken exists:", !!userToken);
    console.log("🔍 GroupChat - isProMember:", isProMember);

    // If isProMember is still undefined, wait for RevenueCat to load
    if (isProMember === undefined) {
      console.log("⏳ GroupChat - Waiting for RevenueCat to load...");
      // Keep initializing true to show loading spinner while waiting
      setInitializing(true);
      setIsDemoUser(false); // Reset demo user state while waiting
      return;
    }

    const demoMode = !userToken || !isProMember;
    console.log("🔍 GroupChat - demoMode:", demoMode);
    setIsDemoUser(demoMode);

    if (demoMode) {
      // For demo users, show restriction message instead of loading chat
      console.log("🚫 GroupChat - In demo mode, stopping initialization");
      setInitializing(false);
      return;
    }

    console.log("📋 GroupChat - Getting user info...");
    const userInfo = await getUserInfo();
    console.log(
      "📋 GroupChat - User info result:",
      userInfo ? "SUCCESS" : "FAILED"
    );

    console.log("📨 GroupChat - Fetching messages...");
    await fetchMessages(userInfo);
    console.log("✅ GroupChat - fetchMessages completed");

    // Check if user has seen the tooltip before
    const tooltipSeen = await AsyncStorage.getItem("groupChatTooltipSeen");

    setTimeout(() => {
      if (!tooltipSeen) {
        setShowTooltip(true);
      }
      setInitializing(false);
    }, 1000);
  };

  const getUserInfo = async () => {
    try {
      console.log("👤 GroupChat - Getting userInfo from AsyncStorage...");
      let userInfo = await AsyncStorage.getItem("userInfo");
      console.log("👤 GroupChat - Raw userInfo:", userInfo ? "EXISTS" : "NULL");

      if (!userInfo) {
        console.log("❌ GroupChat - No userInfo found in AsyncStorage");
        return null;
      }

      let parsedUserInfo = await JSON.parse(userInfo);
      console.log("👤 GroupChat - Parsed userInfo:", {
        userId: parsedUserInfo?.userId,
        firstName: parsedUserInfo?.firstName,
        email: parsedUserInfo?.email,
      });

      setCurrentUser(parsedUserInfo);
      console.log(
        "✅ GroupChat - Current user loaded:",
        parsedUserInfo?.firstName
      );
      return parsedUserInfo;
    } catch (error) {
      console.log("❌ GroupChat - Error getting user info:", error);
      Alert.alert("Σφάλμα", "Δεν μπόρεσε να φορτωθούν τα στοιχεία χρήστη");
      return null;
    }
  };

  const fetchMessages = async (userInfo = null) => {
    try {
      // ✅ Only show loading spinner on first load
      if (isFirstLoad) setLoading(true);

      const userToken = await AsyncStorage.getItem("userToken");
      if (!userToken) {
        console.log("❌ GroupChat - No user token found");
        if (isFirstLoad) setLoading(false);
        return;
      }

      const currentUserInfo = userInfo || currentUser;
      console.log("🌐 GroupChat - Calling getRecentGroupMessagesApi...");
      const response = await getRecentGroupMessagesApi(
        "apiUrl",
        userToken,
        150
      );
      const data = await response.json();

      if (data.resultCode === 0 && data.response?.messages) {
        console.log("✅ GroupChat - Messages received successfully");

        // Transform messages
        const transformedMessages = data.response.messages.map((msg) => {
          const messageUserId =
            typeof msg.userId === "object" && msg.userId !== null
              ? msg.userId._id ||
                msg.userId.toString() ||
                JSON.stringify(msg.userId).replace(/"/g, "")
              : String(msg.userId);
          const currentUserId = String(currentUserInfo?.userId);
          const isCurrentUser = messageUserId === currentUserId;
          return {
            id: msg._id,
            text: msg.message,
            username: msg.authorName,
            date: msg.date,
            userId: msg.userId,
            isCurrentUser,
            isReported: msg.isReported || false,
          };
        });

        // Sort newest → oldest for inverted list
        transformedMessages.sort((a, b) => new Date(b.date) - new Date(a.date));

        if (isFirstLoad) {
          // ✅ Initial load — set everything
          console.log("📍 GroupChat - Initial load, loading all messages");
          setMessages(transformedMessages);
          setIsFirstLoad(false);

          if (transformedMessages.length > 0) {
            latestMessageTimestamp.current = new Date(
              transformedMessages[0].date
            );
          }
        } else {
          // ✅ Only add messages newer than our latest timestamp
          const currentLatest = latestMessageTimestamp.current;
          const newMessages = transformedMessages.filter((msg) => {
            const msgDate = new Date(msg.date);
            return currentLatest ? msgDate > currentLatest : false;
          });

          if (newMessages.length > 0) {
            console.log(`🆕 GroupChat - ${newMessages.length} new messages`);
            latestMessageTimestamp.current = new Date(newMessages[0].date);

            if (isAtBottom) {
              console.log("📍 User at bottom — adding new messages");
              setMessages((prev) => {
                // Deduplicate: filter out messages that already exist
                const existingIds = new Set(prev.map(m => m.id));
                const uniqueNewMessages = newMessages.filter(m => !existingIds.has(m.id));
                return [...uniqueNewMessages, ...prev];
              });
            } else {
              console.log(
                "📍 User reading old messages — storing new messages"
              );
              pendingNewMessages.current = [
                ...newMessages,
                ...pendingNewMessages.current,
              ];
              setNewMessageCount(pendingNewMessages.current.length);
            }
          } else {
            console.log("✅ No new messages — skipping update");
          }
        }
      } else {
        console.log(
          "❌ GroupChat - No messages found or API error:",
          data.message
        );
        setMessages([]);
      }
    } catch (error) {
      console.log("❌ GroupChat - Error fetching messages:", error);
      Alert.alert("Σφάλμα", "Δεν μπόρεσαν να φορτωθούν τα μηνύματα");
    } finally {
      // ✅ Prevent flicker by only toggling off on first load
      if (isFirstLoad) setLoading(false);
      setInitializing(false);
    }
  };

  const sendMessage = async () => {
    console.log("Current user state:", currentUser);
    if (inputText.trim() === "") return;
    if (sending) return; // Prevent double sending

    try {
      setSending(true);
      let userToken = await AsyncStorage.getItem("userToken");

      // Get fresh user info if currentUser is not set
      let userInfo = currentUser;
      if (!userInfo) {
        console.log("Getting fresh user info for sending...");
        let storedUserInfo = await AsyncStorage.getItem("userInfo");
        userInfo = JSON.parse(storedUserInfo);
        setCurrentUser(userInfo);
      }

      if (!userToken || !userInfo) {
        Alert.alert("Σφάλμα", "Δεν βρέθηκαν στοιχεία χρήστη");
        return;
      }

      const messageBody = {
        message: inputText.trim(),
        authorName: `${userInfo.firstName} ${userInfo.lastName}`,
        userId: userInfo.userId,
      };

      console.log("📤 Sending message:", messageBody);
      console.log("📤 Current user ID in ref:", currentUserIdRef.current);

      const response = await sendGroupMessageApi(
        "apiUrl",
        messageBody,
        userToken
      );
      const data = await response.json();

      console.log("Send message response:", data);

      if (data.resultCode === 0) {
        // Message will be received via Socket.IO real-time
        // Clear input immediately for better UX
        setInputText("");
        setInputModalVisible(false); // Close modal after successful send
        console.log("✅ Message sent successfully, waiting for socket event");
      } else {
        Alert.alert("Σφάλμα", data.message || "Το μήνυμα δεν στάλθηκε");
      }
    } catch (error) {
      console.log("Error sending message:", error);
      Alert.alert("Σφάλμα", "Δεν μπόρεσε να σταλεί το μήνυμα");
    } finally {
      setSending(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    // On manual refresh, treat as initial load to get all messages
    setIsFirstLoad(true);
    setNewMessageCount(0);
    pendingNewMessages.current = [];
    await fetchMessages(currentUser);
    setRefreshing(false);
  };

  const handleScroll = (event) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    // For inverted list, check if we're at the top (which is visually bottom)
    // Use stricter threshold (20px) to avoid auto-scrolling when user is reading older messages
    const isNearBottom = contentOffset.y < 20;

    // Only update state if value actually changed (prevents unnecessary re-renders)
    if (isAtBottomRef.current !== isNearBottom) {
      isAtBottomRef.current = isNearBottom;
      setIsAtBottom(isNearBottom);
    }

    // When user scrolls to bottom and there are pending messages, add them
    if (isNearBottom && pendingNewMessages.current.length > 0) {
      console.log(
        "📍 GroupChat - User scrolled to bottom, adding pending messages"
      );
      const messagesToAdd = [...pendingNewMessages.current];
      pendingNewMessages.current = [];
      setNewMessageCount(0);
      setMessages((prevMessages) => {
        // Deduplicate: filter out messages that already exist
        const existingIds = new Set(prevMessages.map(m => m.id));
        const uniqueMessages = messagesToAdd.filter(m => !existingIds.has(m.id));
        return [...uniqueMessages, ...prevMessages];
      });
    }
  };

  const scrollToBottom = () => {
    if (flatListRef.current) {
      // If there are pending new messages, add them
      if (pendingNewMessages.current.length > 0) {
        console.log("📍 GroupChat - Adding pending messages before scrolling");
        const messagesToAdd = [...pendingNewMessages.current];
        pendingNewMessages.current = [];
        setNewMessageCount(0);
        setMessages((prevMessages) => {
          // Deduplicate: filter out messages that already exist
          const existingIds = new Set(prevMessages.map(m => m.id));
          const uniqueMessages = messagesToAdd.filter(m => !existingIds.has(m.id));
          return [...uniqueMessages, ...prevMessages];
        });
      }

      flatListRef.current.scrollToOffset({ offset: 0, animated: true });
      isAtBottomRef.current = true;
      setIsAtBottom(true);
    }
  };

  const formatTime = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleTimeString("el-GR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatMessageDate = (dateString) => {
    const messageDate = new Date(dateString);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const messageDay = new Date(
      messageDate.getFullYear(),
      messageDate.getMonth(),
      messageDate.getDate()
    );

    const time = formatTime(dateString);

    // Check if message is from today
    if (messageDay.getTime() === today.getTime()) {
      return `Σήμερα ${time}`;
    }

    // Check if message is from yesterday
    if (messageDay.getTime() === yesterday.getTime()) {
      return `Χθες ${time}`;
    }

    // Check if message is from this week (within last 7 days)
    const daysDiff = Math.floor(
      (today.getTime() - messageDay.getTime()) / (1000 * 60 * 60 * 24)
    );
    if (daysDiff < 7) {
      const weekday = messageDate.toLocaleDateString("el-GR", {
        weekday: "long",
      });
      return `${weekday} ${time}`;
    }

    // For older messages, show full date
    const formattedDate = messageDate.toLocaleDateString("el-GR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    return `${formattedDate} ${time}`;
  };

  const formatDateSeparator = (dateString) => {
    const messageDate = new Date(dateString);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const messageDay = new Date(
      messageDate.getFullYear(),
      messageDate.getMonth(),
      messageDate.getDate()
    );

    // Check if message is from today
    if (messageDay.getTime() === today.getTime()) {
      return "Σήμερα";
    }

    // Check if message is from yesterday
    if (messageDay.getTime() === yesterday.getTime()) {
      return "Χθες";
    }

    // Check if message is from this week
    const daysDiff = Math.floor(
      (today.getTime() - messageDay.getTime()) / (1000 * 60 * 60 * 24)
    );
    if (daysDiff < 7) {
      return messageDate.toLocaleDateString("el-GR", { weekday: "long" });
    }

    // For older messages, show full date
    return messageDate.toLocaleDateString("el-GR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  };

  const shouldShowDateSeparator = (currentMessage, previousMessage) => {
    if (!previousMessage) return true;

    const currentDate = new Date(currentMessage.date);
    const previousDate = new Date(previousMessage.date);

    const currentDay = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      currentDate.getDate()
    );
    const previousDay = new Date(
      previousDate.getFullYear(),
      previousDate.getMonth(),
      previousDate.getDate()
    );

    return currentDay.getTime() !== previousDay.getTime();
  };

  const handleLongPress = (message) => {
    // Only allow reporting other users' messages that haven't been reported yet
    if (!message.isCurrentUser && !message.isReported) {
      setSelectedMessage(message);
      setReportModalVisible(true);
    }
  };

  const handleReport = async () => {
    if (!reportReason.trim()) {
      Alert.alert("Σφάλμα", "Παρακαλώ επιλέξτε λόγο αναφοράς");
      return;
    }

    try {
      setSubmittingReport(true);
      const userToken = await AsyncStorage.getItem("userToken");
      const currentUserInfo = await AsyncStorage.getItem("userInfo");
      const parsedUserInfo = JSON.parse(currentUserInfo);

      const reportData = {
        messageId: selectedMessage.id,
        reportedUserId: selectedMessage.userId,
        reportedUsername: selectedMessage.username,
        reason: reportReason,
        reportedText: selectedMessage.text,
        reporterUserId: parsedUserInfo.userId,
        reporterUsername: `${parsedUserInfo.firstName} ${parsedUserInfo.lastName}`,
      };

      console.log("Reporting message:", reportData);

      const response = await reportGroupMessageApi(
        "apiUrl",
        reportData,
        userToken
      );
      const data = await response.json();

      if (data.resultCode === 0) {
        // Mark message as reported locally
        setMessages((prevMessages) =>
          prevMessages.map((msg) =>
            msg.id === selectedMessage.id ? { ...msg, isReported: true } : msg
          )
        );

        Alert.alert(
          "Αναφορά εστάλη",
          "Η αναφορά σας έχει σταλεί για επεξεργασία. Ευχαριστούμε που βοηθάτε να διατηρήσουμε την κοινότητα ασφαλή.",
          [{ text: "OK", onPress: closeReportModal }]
        );
      } else {
        Alert.alert(
          "Σφάλμα",
          data.message || "Δεν μπόρεσε να σταλεί η αναφορά."
        );
      }
    } catch (error) {
      console.log("Error reporting message:", error);
      Alert.alert(
        "Σφάλμα",
        "Δεν μπόρεσε να σταλεί η αναφορά. Προσπαθήστε ξανά."
      );
    } finally {
      setSubmittingReport(false);
    }
  };

  const closeReportModal = () => {
    setReportModalVisible(false);
    setSelectedMessage(null);
    setReportReason("");
  };

  const reportReasons = [
    "Ασφάλεια παιδιών",
    "Ανάρμοστο περιεχόμενο",
    "Παρενόχληση ή εκφοβισμός",
    "Spam ή ανεπιθύμητα μηνύματα",
    "Ψευδείς πληροφορίες",
    "Προσβλητική γλώσσα",
    "Άλλο",
  ];

  const dismissTooltip = () => {
    setShowTooltip(false);
    // Optional: Store in AsyncStorage to not show again
    AsyncStorage.setItem("groupChatTooltipSeen", "true");
  };

  const renderMessage = ({ item, index }) => {
    // For inverted list, we need to check in reverse order
    const nextMessage = index > 0 ? messages[index - 1] : null;
    const showDateSeparator = shouldShowDateSeparator(item, nextMessage);

    return (
      <>
        {/* Date Separator */}
        {showDateSeparator && (
          <View
            style={{
              alignItems: "center",
              marginVertical: 16,
            }}
          >
            <View
              style={{
                backgroundColor: colors.Background?.secondary || "#f5f5f5",
                paddingHorizontal: 16,
                paddingVertical: 6,
                borderRadius: 12,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: colors.Text?.secondary || "#666",
                }}
              >
                {formatDateSeparator(item.date)}
              </Text>
            </View>
          </View>
        )}

        {/* Message Bubble */}
        <View
          style={[
            {
              flexDirection: "row",
              marginVertical: 4,
              paddingHorizontal: 16,
            },
            item.isCurrentUser
              ? { justifyContent: "flex-end" }
              : { justifyContent: "flex-start" },
          ]}
        >
          {/* Red flag for reported messages - positioned outside message bubble */}
          {item.isReported && !item.isCurrentUser && (
            <View
              style={{
                marginRight: 6,
                marginTop: 14, // Align with message content
              }}
            >
              <SimpleIcons name="flag" size={16} color="#dc2626" />
            </View>
          )}

          <TouchableOpacity
            onLongPress={() => handleLongPress(item)}
            delayLongPress={500}
            activeOpacity={item.isReported ? 1 : 0.7}
            style={{
              maxWidth: item.isReported && !item.isCurrentUser ? "72%" : "80%", // Adjust for flag space
              minWidth: "40%", // Ensure minimum width for proper text layout
              padding: 12,
              borderRadius: 18,
              backgroundColor: item.isCurrentUser
                ? colors.Main[500]
                : colors.Background.secondary,
              opacity: item.isReported && !item.isCurrentUser ? 0.8 : 1,
            }}
          >
            {!item.isCurrentUser && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  marginBottom: 4,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: colors.Main[600],
                    flex: 1,
                  }}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {item.username}
                </Text>
                {item.isReported && (
                  <Text
                    style={{
                      fontSize: 10,
                      color: "#dc2626",
                      fontWeight: "500",
                    }}
                  >
                    Αναφέρθηκε
                  </Text>
                )}
              </View>
            )}
            <Text
              style={{
                fontSize: 16,
                color: item.isCurrentUser ? "white" : colors.Text.primary,
                lineHeight: 20,
                fontStyle:
                  item.isReported && !item.isCurrentUser ? "italic" : "normal",
              }}
            >
              {item.isReported && !item.isCurrentUser
                ? "Προσωρινά μη διαθέσιμο"
                : item.text}
            </Text>
            <Text
              style={{
                fontSize: 11,
                color: item.isCurrentUser
                  ? "rgba(255,255,255,0.8)"
                  : colors.Text.secondary,
                marginTop: 4,
                textAlign: "right",
              }}
            >
              {formatMessageDate(item.date)}
            </Text>
          </TouchableOpacity>
        </View>
      </>
    );
  };

  // Demo user restriction screen - show this before loading screen
  if (isDemoUser) {
    return (
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colors.Background.primary }}
      >
        <StatusBar
          barStyle="dark-content"
          backgroundColor={colors.Background.primary}
        />

        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.Border?.light || "#e5e5e5",
            backgroundColor: "white",
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: "#fbbf24", // Yellow for demo
              marginRight: 8,
            }}
          />
          <Text
            style={{
              fontSize: 18,
              fontWeight: "600",
              color: colors.Text?.primary || "#000",
              flex: 1,
            }}
          >
            Ομαδικό Chat
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: colors.Text?.secondary || "#666",
            }}
          >
            Δοκιμαστικό
          </Text>
        </View>

        {/* Demo Restriction Content */}
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            paddingHorizontal: 24,
          }}
        >
          <View
            style={{
              backgroundColor: "white",
              borderRadius: 16,
              padding: 24,
              alignItems: "center",
              shadowColor: "#000",
              shadowOffset: {
                width: 0,
                height: 2,
              },
              shadowOpacity: 0.1,
              shadowRadius: 3.84,
              elevation: 5,
            }}
          >
            <SimpleIcons
              name="chat"
              size={64}
              color={colors.Main?.[500] || "#628479"}
              style={{ marginBottom: 16 }}
            />

            <Text
              style={{
                fontSize: 20,
                fontWeight: "600",
                color: colors.Text?.primary || "#000",
                textAlign: "center",
                marginBottom: 12,
              }}
            >
              Ομαδικό Chat
            </Text>

            <Text
              style={{
                fontSize: 16,
                color: colors.Text?.secondary || "#666",
                textAlign: "center",
                lineHeight: 24,
                marginBottom: 24,
              }}
            >
              Το ομαδικό chat είναι διαθέσιμο μόνο για συνδρομητές. Κάντε
              εγγραφή για να συμμετέχετε στις συζητήσεις με άλλους χρήστες!
            </Text>

            <View
              style={{
                flexDirection: "row",
                gap: 12,
                width: "100%",
              }}
            >
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.Main?.[500] || "#628479",
                  paddingVertical: 12,
                  borderRadius: 8,
                  alignItems: "center",
                }}
                onPress={() => {
                  navigation.navigate("Subscription");
                }}
              >
                <Text
                  style={{
                    color: "white",
                    fontSize: 16,
                    fontWeight: "600",
                  }}
                >
                  Εγγραφή
                </Text>
              </TouchableOpacity>
            </View>

            <Text
              style={{
                fontSize: 12,
                color: colors.Text?.secondary || "#666",
                textAlign: "center",
                marginTop: 16,
                fontStyle: "italic",
              }}
            >
              Συνεχίστε να εξερευνάτε τις άλλες λειτουργίες της εφαρμογής σε
              δοκιμαστική λειτουργία
            </Text>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // Loading screen - show after demo user check
  if (loading || initializing) {
    return (
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colors.Background.primary }}
      >
        <StatusBar
          barStyle="dark-content"
          backgroundColor={colors.Background.primary}
        />

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.Border.light,
            backgroundColor: "white",
          }}
        >
          <Text
            style={{
              fontSize: 18,
              fontWeight: "600",
              color: colors.Text.primary,
              flex: 1,
              textAlign: "center",
            }}
          >
            Ομαδικό Chat
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <ActivityIndicator size="large" color={colors.Main[500]} />
          <Text
            style={{
              marginTop: 16,
              fontSize: 16,
              color: colors.Text.secondary,
            }}
          >
            Φόρτωση μηνυμάτων...
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.Background.primary }}
      edges={["top", "left", "right"]}
    >
      <StatusBar
        barStyle="dark-content"
        backgroundColor={colors.Background.primary}
      />

      {/* Header - Fixed, not affected by keyboard */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.Border.light,
          backgroundColor: "white",
        }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: colors.Success.primary,
            marginRight: 8,
          }}
        />
        <Text
          style={{
            fontSize: 18,
            fontWeight: "600",
            color: colors.Text.primary,
            flex: 1,
          }}
        >
          Ομαδικό Chat
        </Text>
        <Text
          style={{
            fontSize: 12,
            color: colors.Text.secondary,
          }}
        >
          {messages.length >= 100
            ? "100+ μηνύματα"
            : `${messages.length} μηνύματα`}
        </Text>
      </View>

      {/* Main content */}
      <View style={{ flex: 1 }}>

        {/* Tooltip */}
        {showTooltip && (
          <Animatable.View
            animation="slideInDown"
            duration={600}
            easing="ease-out"
            style={{
              backgroundColor: colors.Main[600],
              paddingHorizontal: 16,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              borderBottomWidth: 1,
              borderBottomColor: colors.Border?.light || "#e5e5e5",
              shadowColor: "#000",
              shadowOffset: {
                width: 0,
                height: 2,
              },
              shadowOpacity: 0.25,
              shadowRadius: 3.84,
              elevation: 5,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  color: "white",
                  fontSize: 14,
                  fontWeight: "600",
                  marginBottom: 4,
                }}
              >
                💬 Καλώς ήρθατε στο Ομαδικό Chat!
              </Text>
              <Text
                style={{
                  color: "rgba(255,255,255,0.9)",
                  fontSize: 12,
                  lineHeight: 16,
                }}
              >
                Κρατήστε πατημένο οποιοδήποτε μήνυμα για να το αναφέρετε.
                Μοιραστείτε ιδέες και συζητήστε με άλλους χρήστες!
              </Text>
            </View>
            <TouchableOpacity
              onPress={dismissTooltip}
              style={{
                padding: 8,
                marginLeft: 8,
                borderRadius: 20,
              }}
              activeOpacity={0.7}
            >
              <SimpleIcons
                name="close"
                size={20}
                color="rgba(255,255,255,0.9)"
              />
            </TouchableOpacity>
          </Animatable.View>
        )}

        {/* Messages */}
        <FlatList
          ref={flatListRef}
          data={messages}
          renderItem={renderMessage}
          keyExtractor={(item) => item.id}
          inverted
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingVertical: 8 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.Main[500]}
            />
          }
          showsVerticalScrollIndicator={false}
          onScroll={handleScroll}
          scrollEventThrottle={100}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        />

        {/* New Messages Banner */}
        {newMessageCount > 0 && (
          <Animatable.View
            animation="fadeInUp"
            duration={300}
            style={{
              position: "absolute",
              bottom: 80,
              alignSelf: "center",
              backgroundColor: colors.Main[500],
              paddingHorizontal: 16,
              paddingVertical: 10,
              borderRadius: 20,
              flexDirection: "row",
              alignItems: "center",
              shadowColor: "#000",
              shadowOffset: {
                width: 0,
                height: 2,
              },
              shadowOpacity: 0.25,
              shadowRadius: 3.84,
              elevation: 5,
            }}
          >
            <TouchableOpacity
              onPress={scrollToBottom}
              style={{
                flexDirection: "row",
                alignItems: "center",
              }}
              activeOpacity={0.7}
            >
              <SimpleIcons
                name="arrow-down"
                size={16}
                color="white"
                style={{ marginRight: 8 }}
              />
              <Text
                style={{
                  color: "white",
                  fontSize: 14,
                  fontWeight: "600",
                }}
              >
                {newMessageCount === 1
                  ? "1 νέο μήνυμα"
                  : `${newMessageCount} νέα μηνύματα`}
              </Text>
            </TouchableOpacity>
          </Animatable.View>
        )}

        {/* Fake Input - Opens Modal */}
        <TouchableOpacity
          onPress={() => setInputModalVisible(true)}
          activeOpacity={0.7}
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: 16,
            borderTopWidth: 1,
            borderTopColor: colors.Border.light,
            backgroundColor: "white",
          }}
        >
          <View
            style={{
              flex: 1,
              borderWidth: 1,
              borderColor: colors.Border.light,
              borderRadius: 20,
              paddingHorizontal: 16,
              paddingVertical: 12,
              backgroundColor: colors.Background.primary,
              marginRight: 8,
            }}
          >
            <Text
              style={{
                fontSize: 16,
                color: colors.Text.secondary,
              }}
            >
              Γράψτε ένα μήνυμα...
            </Text>
          </View>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: colors.Border.light,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <SimpleIcons
              name="send"
              size={20}
              color={colors.Text.secondary}
            />
          </View>
        </TouchableOpacity>

        {/* Chat Input Modal */}
        <ChatInputModal
          visible={inputModalVisible}
          onClose={() => setInputModalVisible(false)}
          inputText={inputText}
          onChangeText={setInputText}
          onSend={sendMessage}
          sending={sending}
        />

        {/* Report Modal */}
        <Modal
          animationType="slide"
          transparent={true}
          visible={reportModalVisible}
          onRequestClose={closeReportModal}
        >
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: "rgba(0, 0, 0, 0.5)",
            }}
          >
            <View
              style={{
                backgroundColor: "white",
                borderRadius: 16,
                padding: 24,
                width: "90%",
                maxHeight: "80%",
              }}
            >
              {/* Header */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  marginBottom: 20,
                }}
              >
                <SimpleIcons
                  name="report"
                  size={24}
                  color={colors.Error?.primary || "#dc2626"}
                />
                <Text
                  style={{
                    fontSize: 20,
                    fontWeight: "600",
                    color: colors.Text?.primary || "#000",
                    marginLeft: 8,
                    flex: 1,
                  }}
                >
                  Αναφορά μηνύματος
                </Text>
                <TouchableOpacity onPress={closeReportModal}>
                  <SimpleIcons
                    name="close"
                    size={24}
                    color={colors.Text?.secondary || "#666"}
                  />
                </TouchableOpacity>
              </View>

              {/* Message Preview */}
              {selectedMessage && (
                <View
                  style={{
                    backgroundColor: colors.Background?.secondary || "#f5f5f5",
                    padding: 12,
                    borderRadius: 8,
                    marginBottom: 20,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: colors.Text?.secondary || "#666",
                      marginBottom: 4,
                    }}
                  >
                    Μήνυμα από: {selectedMessage.username}
                  </Text>
                  <Text
                    style={{
                      fontSize: 14,
                      color: colors.Text?.primary || "#000",
                    }}
                  >
                    "{selectedMessage.text}"
                  </Text>
                </View>
              )}

              {/* Report Reasons */}
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "600",
                  color: colors.Text?.primary || "#000",
                  marginBottom: 12,
                }}
              >
                Λόγος αναφοράς:
              </Text>

              <View style={{ marginBottom: 20 }}>
                {reportReasons.map((reason) => (
                  <TouchableOpacity
                    key={reason}
                    onPress={() => setReportReason(reason)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingVertical: 8,
                      paddingHorizontal: 4,
                    }}
                  >
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 10,
                        borderWidth: 2,
                        borderColor:
                          reportReason === reason
                            ? colors.Main?.[500] || "#628479"
                            : colors.Border?.light || "#ccc",
                        backgroundColor:
                          reportReason === reason
                            ? colors.Main?.[500] || "#628479"
                            : "transparent",
                        justifyContent: "center",
                        alignItems: "center",
                        marginRight: 12,
                      }}
                    >
                      {reportReason === reason && (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: "white",
                          }}
                        />
                      )}
                    </View>
                    <Text
                      style={{
                        fontSize: 14,
                        color: colors.Text?.primary || "#000",
                      }}
                    >
                      {reason}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Action Buttons */}
              <View
                style={{
                  flexDirection: "row",
                  gap: 12,
                }}
              >
                <TouchableOpacity
                  onPress={closeReportModal}
                  style={{
                    flex: 1,
                    paddingVertical: 12,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: colors.Border?.light || "#ccc",
                    backgroundColor: "transparent",
                  }}
                >
                  <Text
                    style={{
                      textAlign: "center",
                      fontSize: 16,
                      fontWeight: "600",
                      color: colors.Text?.secondary || "#666",
                    }}
                  >
                    Ακύρωση
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleReport}
                  disabled={!reportReason.trim() || submittingReport}
                  style={{
                    flex: 1,
                    paddingVertical: 12,
                    borderRadius: 8,
                    backgroundColor:
                      reportReason.trim() && !submittingReport
                        ? colors.Error?.primary || "#dc2626"
                        : colors.Border?.light || "#ccc",
                  }}
                >
                  {submittingReport ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Text
                      style={{
                        textAlign: "center",
                        fontSize: 16,
                        fontWeight: "600",
                        color: "white",
                      }}
                    >
                      Αναφορά
                    </Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* Disclaimer */}
              <Text
                style={{
                  fontSize: 12,
                  color: colors.Text?.secondary || "#666",
                  textAlign: "center",
                  marginTop: 16,
                  lineHeight: 16,
                }}
              >
                Οι αναφορές εξετάζονται από την ομάδα μας. Η κατάχρηση του
                συστήματος αναφοράς μπορεί να οδηγήσει σε περιορισμούς του
                λογαριασμού σας.
              </Text>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
};

export default GroupChatScreen;
